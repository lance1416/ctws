import type { DeletionCounts, ObjectType } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import type { LinkRegistry } from '../links/registry'
import { remindersOf } from '../reminders/mine'
import { unconnected } from '../resources'
import { resources } from '../resources/tables'

const tally = z.object({ reminders: z.number(), connections: z.number(), withWhy: z.number() })

export const NOTHING_GOES: DeletionCounts = {
  savedLinks: 0,
  reminders: 0,
  connections: 0,
  connectionsWithWhy: 0,
  meetings: 0,
  messages: 0,
}

/**
 * Counts what `bury` takes with `gone`, the thing being deleted and whatever goes with it, and
 * where else `thing` is named. A count here for each thing a person can have put on it; in a team a
 * reminder is its member's alone, so those of the others go too and are not told of.
 */
export async function goesWith(
  registry: LinkRegistry,
  q: Queryable,
  ctx: Actor,
  thing: { type: ObjectType; ids: readonly string[] },
  gone: readonly { type: ObjectType; id: string }[],
): Promise<DeletionCounts> {
  const { workspaceId } = ctx
  const { table, his } = remindersOf(ctx)
  const ends = sql.join(
    gone.map((g) => sql`(${g.type}, ${g.id}::uuid)`),
    sql`, `,
  )
  const [counted] = rowsOf(
    await q.execute(sql`
      select
        (select count(*)::int from ${ident(table)} t
         where ${his} and (t.object_type, t.object_id) in (${ends}))
          as reminders,
        count(*)::int as connections, count(note)::int as "withWhy"
      from relations
      where workspace_id = ${workspaceId} and origin = 'manual'
        and ((from_type, from_id) in (${ends}) or (to_type, to_id) in (${ends}))`),
    tally,
  )
  const held = await q
    .select()
    .from(resources)
    .where(
      within(
        scoped(resources, workspaceId),
        sql`(${resources.ownerType}, ${resources.ownerId}) in (${ends})`,
      ),
    )
  // As each owner's own list shows them: an address that is a connection is counted there.
  const owners = new Map<string, typeof held>()
  for (const r of held) {
    const key = `${r.ownerType}:${r.ownerId}`
    owners.set(key, [...(owners.get(key) ?? []), r])
  }
  let savedLinks = 0
  for (const rows of owners.values()) {
    const { ownerType: type, ownerId: id } = rows[0]!
    savedLinks += (await unconnected(registry, q, ctx, { type, ids: [id] }, rows)).length
  }
  const named = async (by: ObjectType) =>
    (await registry.of(by).namedIn?.(q, workspaceId, thing)) ?? 0
  return {
    savedLinks,
    reminders: counted!.reminders,
    connections: counted!.connections,
    connectionsWithWhy: counted!.withWhy,
    meetings: await named('meeting'),
    messages: await named('communication'),
  }
}
