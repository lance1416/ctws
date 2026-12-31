import type { Deletion, DeletedResponse, MeetingId, WorkspaceId } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { sqlValues } from '../../platform/db/sql'
import type { LocalTime } from '../../platform/zone'
import { type Changing, keep } from '../../shell/deletions'
import { bury, carrying, handOverNoting } from '../../shell/tombstones'
import { closeGap, partsOf } from './parts'
import type { SeriesRow } from './queries'

/**
 * What goes in one delete of a meeting: whole parts of its series, and, where the series ends at a
 * date and stays, the changed dates from there on and the rule it gets.
 */
export type Removal = {
  tx: Tx
  ctx: Actor
  /** The meeting the delete was asked of. */
  series: SeriesRow
  gone: readonly SeriesRow[]
  span: NonNullable<Deletion['meeting']>
  /** Set where `series` stays and ends before this date, with the rule that says so. */
  ended?: { from: LocalTime; rrule: string }
}

const amongst = (column: string, ids: readonly string[]): SQL =>
  ids.length === 0 ? sql`false` : sql`t.${sql.identifier(column)} in (${sqlValues(ids)})`

/**
 * Takes them, keeping one copy by which all of it comes back. Where one part of a series changed
 * from a date on goes and others stay, those keep its tasks and links: they were shown on all of
 * them.
 */
export async function remove({
  tx,
  ctx,
  series,
  gone,
  span,
  ended,
}: Removal): Promise<DeletedResponse['undo']> {
  const { workspaceId } = ctx
  const ids = gone.map((p) => p.id)
  const changed: Changing[] = []
  const stay = (await partsOf(tx, workspaceId, series.id)).filter((id) => !ids.includes(id))
  const kept = stay.at(-1)
  if (kept) {
    const moved = await handOverNoting(tx, ctx, 'meeting', ids, kept)
    changed.push(...moved.changed)
    if (moved.reminder) changed.push(carrying('meetings', kept, moved.reminder))
    // Only a part on its own has one that goes on from it: the later ones go together.
    if (gone.length === 1) changed.push(...(await closingGap(tx, workspaceId, gone[0]!.id)))
  }
  if (ended) {
    changed.push({
      table: 'meetings',
      where: sql`t.id = ${series.id}`,
      now: { rrule: ended.rrule },
      edited: true,
    })
  }
  const entry = {
    type: 'meeting' as const,
    id: series.id,
    title: series.title,
    facts: {
      in: series.projectId
        ? { type: 'project' as const, id: series.projectId, title: series.projectName! }
        : null,
      meeting: span,
    },
    rows: [
      { table: 'meetings', where: amongst('id', ids) },
      { table: 'meeting_attendees', where: amongst('meeting_id', ids) },
      { table: 'meeting_deleted_attendees', where: amongst('meeting_id', ids) },
      {
        table: 'meeting_exceptions',
        where: ended
          ? sql`(${amongst('meeting_id', ids)}
              or (t.meeting_id = ${series.id} and t.recurrence_id >= ${ended.from}))`
          : amongst('meeting_id', ids),
      },
    ],
    changed,
  }
  const graves = gone.map((p) => ({
    type: 'meeting' as const,
    id: p.id,
    title: p.title,
    place: { projectId: p.projectId, projectName: p.projectName },
  }))
  // With no part going there is nothing to bury: only the end of the series is kept.
  const undo =
    graves.length > 0
      ? await bury(tx, ctx, graves, entry)
      : await keep(tx, ctx, entry, {
          rows: [],
          changed: [],
          files: sql`select id from files where false`,
        })
  if (ids.length > 0) {
    await tx.execute(sql`
      delete from meetings where workspace_id = ${workspaceId} and id in (${sqlValues(ids)})`)
  }
  return undo
}

/** `closeGap`, noting for the copy which parts it pointed past the one that goes. */
async function closingGap(tx: Tx, workspaceId: WorkspaceId, gone: MeetingId): Promise<Changing[]> {
  const payloads = async (where: SQL) =>
    rowsOf(
      await tx.execute(sql`select id::text, payload from events where ${where}`),
      z.object({ id: z.string(), payload: z.record(z.string(), z.unknown()) }),
    )
  const before = await payloads(sql`
    workspace_id = ${workspaceId} and object_type = 'meeting' and type = 'created'
    and payload #>> '{to,continuedFrom}' = ${gone}`)
  await closeGap(tx, workspaceId, gone)
  if (before.length === 0) return []
  const after = new Map(
    (await payloads(sql`id in (${sqlValues(before.map((e) => e.id))})`)).map((e) => [
      e.id,
      e.payload,
    ]),
  )
  return before.flatMap(({ id, payload }) => {
    const now = after.get(id)!
    return JSON.stringify(now) === JSON.stringify(payload)
      ? []
      : [{ table: 'events', where: sql`t.id = ${id}`, was: { payload }, now: { payload: now } }]
  })
}
