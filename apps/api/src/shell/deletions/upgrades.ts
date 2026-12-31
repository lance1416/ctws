import type { Change, Group, Kept } from './kept'

/**
 * What a migration did to rows, for rows that were saved before it: one that renames, drops,
 * splits or tightens a column of a table that is kept has a step here, under its number. A step
 * is given one group of rows, or one change, of any table; it answers with what they are now, and
 * throws `TooOldError` when it cannot say. A new column needs none: it gets its default.
 */
export type Step = {
  rows?: (group: Group) => Group[]
  change?: (change: Change) => Change[]
}

const UPGRADES: Readonly<Record<number, Step>> = {}

/** The copy as the database of now would have written it. */
export function upgraded(kept: Kept, steps: Readonly<Record<number, Step>> = UPGRADES): Kept {
  const numbers = Object.keys(steps)
    .map(Number)
    .sort((a, b) => a - b)
  // Each says which step it had last: it may be handed to another copy and be read again there.
  const run = <T extends { schema: number }>(first: T, step: (n: number, one: T) => T[]) =>
    numbers
      .filter((n) => n > first.schema)
      .reduce(
        (now, n) => now.flatMap((one) => step(n, one)).map((t) => ({ ...t, schema: n })),
        [first],
      )
  const groups = (all: Group[]) =>
    all.flatMap((g) => run(g, (n, one) => steps[n]!.rows?.(one) ?? [one]))
  return {
    rows: groups(kept.rows),
    changed: kept.changed.flatMap((c) => run(c, (n, one) => steps[n]!.change?.(one) ?? [one])),
    made: groups(kept.made),
    files: kept.files,
  }
}
