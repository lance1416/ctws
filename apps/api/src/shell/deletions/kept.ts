import { z } from 'zod'

/** A row as `to_jsonb` wrote it: by its columns' names, every value as the database prints it. */
export type SavedRow = Record<string, unknown>

/**
 * Rows of one table, and the number of the last migration of the database they were taken from.
 * Each group has its own: a link handed over by a later restore is newer than what it joins.
 */
const group = z.object({
  schema: z.number().int(),
  table: z.string(),
  rows: z.array(z.record(z.string(), z.unknown())),
})
export type Group = z.infer<typeof group>

/** Columns the delete changed in a row that stays: put back where they still are `now`. */
export const changeSchema = z.object({
  schema: z.number().int(),
  table: z.string(),
  id: z.string(),
  was: z.record(z.string(), z.unknown()),
  now: z.record(z.string(), z.unknown()),
  /** Whether the change counted as an edit of the row, so putting it back is one too. */
  edited: z.boolean(),
})
export type Change = z.infer<typeof changeSchema>

export const keptSchema = z.object({
  /** In the order they go back: a row after what it points at. */
  rows: z.array(group),
  changed: z.array(changeSchema),
  /** What the delete made, as it was then: the next one of a repeating task, with its web links. */
  made: z.array(group),
  files: z.array(z.string()),
})
export type Kept = z.infer<typeof keptSchema>

/** All the saved rows of a table. */
export const rowsIn = (groups: readonly Group[], table: string): SavedRow[] =>
  groups.filter((g) => g.table === table).flatMap((g) => g.rows)
