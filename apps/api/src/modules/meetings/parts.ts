import { localTime, type MeetingId, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { LocalTime } from '../../platform/zone'

/**
 * A change "from this one on" makes a second series, whose `created` event names the one it
 * continues. To a person the two, and any made from them, are one: its parts.
 */
const continued = (workspaceId: WorkspaceId) => sql`
  select object_id::text as part, payload #>> '{to,continuedFrom}' as earlier,
    payload #>> '{to,from}' as split
  from events
  where workspace_id = ${workspaceId} and object_type = 'meeting' and type = 'created'
    and payload #>> '{to,continuedFrom}' is not null`

/** The parts still there of the series `id` is one of, earliest first; a whole one is its own. */
export async function partsOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: string,
): Promise<MeetingId[]> {
  // Walked through parts since deleted too, which may be all that joins two others.
  const found = await q.execute(sql`
    with recursive link as (${continued(workspaceId)}),
    whole(id) as (
      select ${id}::text
      union
      select case when l.part = w.id then l.earlier else l.part end
      from whole w join link l on l.part = w.id or l.earlier = w.id
    )
    select m.id::text from whole w join meetings m on m.id = w.id::uuid
    where m.workspace_id = ${workspaceId} and m.deleted_at is null
    order by m.starts_local, m.id
  `)
  return rowsOf(found, z.object({ id: z.string() })).map((r) => r.id as MeetingId)
}

/**
 * The start of the day the next part takes over from `id`, which has none of its own from there on:
 * that of the split, or the next one's first where that was moved to before it. Null where `id` is
 * the last part, or whole.
 */
export async function nextPartFrom(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: MeetingId,
): Promise<LocalTime | null> {
  const parts = await partsOf(q, workspaceId, id)
  if (parts.length < 2) return null
  // By where each was split off, as it was then: one moved since may start before what it continues.
  const links = rowsOf(
    await q.execute(sql`
      select l.part, l.earlier, l.split from (${continued(workspaceId)}) l
      left join meetings m on m.id = l.part::uuid
      order by coalesce(l.split, m.starts_local), l.part`),
    z.object({ part: z.string(), earlier: z.string(), split: localTime.nullable() }),
  )
  // Each is followed by those split off it, a later split before an earlier one's own.
  const from = (at: string): string[] => [
    at,
    ...links.filter((l) => l.earlier === at).flatMap((l) => from(l.part)),
  ]
  const inOrder = from(firstOf(links)(id)).filter((part) => parts.some((there) => there === part))
  const next = inOrder[inOrder.indexOf(id) + 1]
  if (!next) return null
  const found = await q.execute(sql`select starts_local as start from meetings where id = ${next}`)
  const start = rowsOf(found, z.object({ start: localTime }))[0]!.start
  const split = links.find((l) => l.part === next)?.split
  return `${(split && split < start ? split : start).slice(0, 10)}T00:00` as LocalTime
}

/** For a read of every series: what each one is a part of, by one name for each whole. */
export async function wholes(
  q: Queryable,
  workspaceId: WorkspaceId,
): Promise<(id: MeetingId) => string> {
  const links = rowsOf(
    await q.execute(continued(workspaceId)),
    z.object({ part: z.string(), earlier: z.string() }),
  )
  return firstOf(links)
}

/** The first part of the whole that each is one of, deleted or not. */
const firstOf = (links: readonly { part: string; earlier: string }[]) => {
  const above = new Map(links.map((l) => [l.part, l.earlier]))
  return (id: MeetingId): string => {
    let at: string = id
    for (let next = above.get(at); next; next = above.get(at)) at = next
    return at
  }
}

/** Keeps the parts on each side of one about to go joined: what continued it continues its own. */
export async function closeGap(tx: Tx, workspaceId: WorkspaceId, gone: MeetingId): Promise<void> {
  await tx.execute(sql`
    update events later
    set payload = jsonb_set(later.payload, '{to,continuedFrom}', own.payload #> '{to,continuedFrom}')
    from events own
    where own.object_type = 'meeting' and own.object_id = ${gone} and own.type = 'created'
      and own.payload #>> '{to,continuedFrom}' is not null
      and later.workspace_id = ${workspaceId} and later.object_type = 'meeting'
      and later.type = 'created' and later.payload #>> '{to,continuedFrom}' = ${gone}
  `)
}
