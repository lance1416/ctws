import type { ObjectType } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import type { Changing } from '../deletions/keep'
import { handOver } from './store'

/** The columns by which a web link and a connection say whose they are. */
const HELD = [
  ['resources', 'owner_id', sql`owner_type`],
  ['relations', 'from_id', sql`from_type`],
  ['relations', 'to_id', sql`to_type`],
] as const

/**
 * `handOver`, noting for the copy of the delete what it moved, so that a restore moves it back:
 * where it is still on the one it was given to.
 */
export async function handOverNoting(
  tx: Tx,
  ctx: Actor,
  type: ObjectType,
  goneId: string,
  keptId: string,
): Promise<Changing[]> {
  const before = await Promise.all(
    HELD.map(async ([table, column, of]) =>
      rowsOf(
        await tx.execute(sql`
          select id::text from ${ident(table)}
          where ${of} = ${type} and ${ident(column)} = ${goneId}`),
        z.object({ id: z.string() }),
      ).map((r) => r.id),
    ),
  )
  await handOver(tx, ctx, type, goneId, keptId)
  return HELD.flatMap(([table, column], i) =>
    before[i]!.length === 0
      ? []
      : [
          {
            table,
            where: sql`t.id = any(${sql.param(before[i])}::uuid[]) and t.${ident(column)} = ${keptId}`,
            was: { [column]: goneId },
            now: { [column]: keptId },
          },
        ],
  )
}
