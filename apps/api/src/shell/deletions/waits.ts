import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor, Moment } from '../../platform/db/scope'
import { canComeBack, ofWorkspace } from './keep'
import type { Change, Group } from './kept'

/** One row, by its table and its id. */
export const rowAt = z.object({ table: z.string(), id: z.string() })
type RowAt = z.infer<typeof rowAt>

/** A change that cannot be made until `for` is there. */
export type Waiting = { for: RowAt; change: Change }

/** Adds to the copy of another delete, to go back with it. */
export async function handTo(
  tx: Tx,
  { workspaceId }: Moment,
  id: string,
  part: { rows: readonly Group[] } | { changed: readonly Change[] },
) {
  const [[name, added]] = Object.entries(part) as [[string, readonly unknown[]]]
  await tx.execute(sql`
    update deletions
    set kept = jsonb_set(kept, array[${name}::text],
      (kept -> ${name}::text) || ${JSON.stringify(added)}::jsonb)
    where id = ${id} and workspace_id = ${workspaceId}`)
}

const keyOf = (row: RowAt) => `${row.table}:${row.id}`

/** The copies that have these rows, of those that can still go back. */
async function copiesOf(
  tx: Tx,
  { workspaceId, now }: Actor,
  rows: readonly RowAt[],
  but: string | null = null,
): Promise<ReadonlyMap<string, string>> {
  const found = rowsOf(
    await tx.execute(sql`
      with asked as (
        select distinct * from unnest(
          ${sql.param(rows.map((r) => r.table))}::text[], ${sql.param(rows.map((r) => r.id))}::text[]
        ) as a(name, id))
      select a.name as "table", a.id, d.id::text as "deletionId"
      from deletions d, jsonb_array_elements(d.kept -> 'rows') g,
        jsonb_array_elements(g -> 'rows') r, asked a
      where d.workspace_id = ${workspaceId} and ${canComeBack(now)}
        and d.object_id is distinct from ${but}::uuid
        and g ->> 'table' = a.name and r ->> 'id' = a.id`),
    rowAt.extend({ deletionId: z.string() }),
  )
  return new Map(found.map((f) => [keyOf(f), f.deletionId]))
}

/** Hands each change to the copy that has the row it waits for. Without one it is dropped. */
export async function handChanges(tx: Tx, ctx: Actor, waiting: readonly Waiting[]): Promise<void> {
  if (waiting.length === 0) return
  const copies = await copiesOf(
    tx,
    ctx,
    waiting.map((w) => w.for),
  )
  const handed = new Map<string, Change[]>()
  for (const w of waiting) {
    const id = copies.get(keyOf(w.for))
    if (id) handed.set(id, [...(handed.get(id) ?? []), w.change])
  }
  for (const [id, changed] of handed) await handTo(tx, ctx, id, { changed })
}

/** Whether a row can still come back with a delete that has it, other than that of `but`. */
export const inACopy = async (
  tx: Tx,
  ctx: Actor,
  row: RowAt,
  { but }: { but?: string } = {},
): Promise<boolean> => (await copiesOf(tx, ctx, [row], but)).size > 0

/**
 * The thing whose delete took this row, while that can be undone, or null. A copy can have a row
 * that stayed: that one is among its changes too.
 */
export async function wentWith(
  q: Queryable,
  { workspaceId, now }: Actor,
  { table, id }: RowAt,
): Promise<string | null> {
  const [last] = rowsOf(
    await q.execute(sql`
      select d.object_id::text as id,
        exists (select 1 from jsonb_array_elements(d.kept -> 'changed') c
          where c ->> 'table' = ${table} and c ->> 'id' = ${id}) as stayed
      from deletions d
      where ${ofWorkspace(workspaceId)} and ${canComeBack(now)}
        and exists (
          select 1 from jsonb_array_elements(d.kept -> 'rows') g, jsonb_array_elements(g -> 'rows') r
          where g ->> 'table' = ${table} and r ->> 'id' = ${id})
      order by d.id desc limit 1`),
    z.object({ id: z.string(), stayed: z.boolean() }),
  )
  return last && !last.stayed ? last.id : null
}
