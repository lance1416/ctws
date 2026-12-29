/** The rows under their heads, in the order they come: a head once, however the rows are mixed. */
export function inGroups<T>(
  rows: readonly T[],
  headOf: (row: T) => string,
): { head: string; rows: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const head = headOf(row)
    const group = groups.get(head)
    if (group) group.push(row)
    else groups.set(head, [row])
  }
  return [...groups].map(([head, of]) => ({ head, rows: of }))
}
