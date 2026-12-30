import { inArray, type SQL } from 'drizzle-orm'
import type { PgColumn, PgInsertValue, PgTable } from 'drizzle-orm/pg-core'
import { v7 as uuidv7 } from 'uuid'
import type { Tx } from './client'

/**
 * Makes `rows` the whole set that `owned` selects: an owner's child rows are written as a set,
 * never patched one by one. Inside the caller's transaction, so no reader sees the set half-made.
 */
export async function replaceRows<T extends PgTable>(
  tx: Tx,
  table: T,
  owned: SQL,
  rows: PgInsertValue<T>[],
): Promise<void> {
  await tx.delete(table).where(owned)
  if (rows.length > 0) await tx.insert(table).values(rows)
}

/**
 * The id of each row of a set about to be written: its own, that of the same row in the set as it
 * is, or a new one. An id that is some other owner's row is not taken.
 */
export async function idsToKeep<T extends { id?: string | undefined }>(
  tx: Tx,
  table: PgTable & { id: PgColumn },
  current: readonly (T & { id: string })[],
  next: readonly T[],
  same: (a: T, b: T) => boolean,
): Promise<string[]> {
  const mine = new Set(current.map((c) => c.id))
  const unknown = next.flatMap(({ id }) => (id !== undefined && !mine.has(id) ? [id] : []))
  const elsewhere =
    unknown.length === 0
      ? []
      : await tx.select({ id: table.id }).from(table).where(inArray(table.id, unknown))
  const used = new Set(elsewhere.map((r) => r.id as string))
  const own = next.map(({ id }) => {
    if (id === undefined || used.has(id)) return undefined
    used.add(id)
    return id
  })
  return next.map((item, i) => {
    const id = own[i] ?? current.find((c) => !used.has(c.id) && same(c, item))?.id ?? uuidv7()
    used.add(id)
    return id
  })
}
