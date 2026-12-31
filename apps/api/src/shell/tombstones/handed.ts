import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { canComeBack, type Changing, ofWorkspace } from '../deletions/keep'
import { handOver } from './store'

/** The columns by which a web link and a connection say whose they are. */
const HELD = [
  ['resources', 'owner_id', sql`t.owner_type`],
  ['relations', 'from_id', sql`t.from_type`],
  ['relations', 'to_id', sql`t.to_type`],
] as const

/**
 * `handOver`, noting for the copy of the delete which web links and connections were the thing's
 * own. One that it only holds for another, deleted before it, is in the copy of that one.
 */
export async function handOverNoting(
  tx: Tx,
  ctx: Actor,
  type: 'communication' | 'meeting',
  goneIds: readonly string[],
  keptId: string,
): Promise<Changing[]> {
  const held: Changing[] = []
  for (const goneId of goneIds) {
    const own = []
    for (const [table, column, of] of HELD) {
      const found = await tx.execute(sql`
        select t.id::text from ${ident(table)} t
        where ${of} = ${type} and t.${ident(column)} = ${goneId} and not exists (
          select 1 from deletions d, jsonb_array_elements(d.kept -> 'changed') c
          where ${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)}
            and d.object_type = ${type} and c ->> 'table' = ${table} and c ->> 'id' = t.id::text
            and (c -> 'held')::boolean and c -> 'was' ? ${column})`)
      own.push({
        table,
        column,
        ids: rowsOf(found, z.object({ id: z.string() })).map((r) => r.id),
      })
    }
    await handOver(tx, ctx, type, goneId, keptId)
    for (const { table, column, ids } of own) {
      if (ids.length === 0) continue
      held.push({
        table,
        where: sql`t.id = any(${sql.param(ids)}::uuid[]) and t.${ident(column)} = ${keptId}`,
        was: { [column]: goneId },
        now: {},
        held: true,
      })
    }
  }
  return held
}
