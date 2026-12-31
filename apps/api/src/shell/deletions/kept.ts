import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

/** A row as `to_jsonb` wrote it: by its columns' names, every value as the database prints it. */
export type SavedRow = Record<string, unknown>

/**
 * Rows of one table, and the number of the last migration of the database they were taken from.
 * Each group has its own: a link handed over by a later restore is newer than what it joins.
 */
export const groupSchema = z.object({
  schema: z.number().int(),
  table: z.string(),
  rows: z.array(z.record(z.string(), z.unknown())),
})
export type Group = z.infer<typeof groupSchema>

/** Columns the delete changed in a row that stays: put back where they still are `now`. */
export const changeSchema = z.object({
  schema: z.number().int(),
  table: z.string(),
  id: z.string(),
  was: z.record(z.string(), z.unknown()),
  now: z.record(z.string(), z.unknown()),
  /** Whether the change counted as an edit of the row, so putting it back is one too. */
  edited: z.boolean(),
  /**
   * The row is the deleted thing's own and only held for it: it is taken back whatever holds it
   * now, a thing that is there or the copy of one deleted since.
   */
  held: z.boolean().optional(),
})
export type Change = z.infer<typeof changeSchema>

export const keptSchema = z.object({
  /** In the order they go back: a row after what it points at. */
  rows: z.array(groupSchema),
  changed: z.array(changeSchema),
  /** What the delete made, as it was then: the next one of a repeating task, with its web links. */
  made: z.array(groupSchema),
  files: z.array(z.string()),
})
export type Kept = z.infer<typeof keptSchema>

/** All the saved rows of a table. */
export const rowsIn = (groups: readonly Group[], table: string): SavedRow[] =>
  groups.filter((g) => g.table === table).flatMap((g) => g.rows)

/**
 * Puts into a saved row what others would set back in it, as far as that still fits, and takes it
 * out of `changed`: its kind then sees the row as it will be, and what of that cannot be now.
 */
export function takeOwnChanges(kept: Kept, table: string, id: string): SavedRow {
  const row = rowsIn(kept.rows, table).find((r) => r.id === id)!
  const own = kept.changed.filter((c) => c.table === table && c.id === id)
  for (const { was, now } of own) {
    if (Object.entries(now).every(([c, v]) => isDeepStrictEqual(row[c] ?? null, v))) {
      Object.assign(row, was)
    }
  }
  kept.changed = kept.changed.filter((c) => !own.includes(c))
  return row
}
