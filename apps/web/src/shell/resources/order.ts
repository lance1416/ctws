import type { ResourceResponse } from '@ctws/contracts'

type Id = ResourceResponse['id']
type Row = Pick<ResourceResponse, 'id' | 'pinnedRank'>

/**
 * The resource at `from` moved to `to`: the rows in their new order, the pinned ones numbered
 * again in that order, and the neighbour the server is told it now sits beside. Null when it does
 * not move.
 */
export function moveRow<R extends Row>(
  rows: readonly R[],
  from: number,
  to: number,
): { rows: R[]; body: { beforeId: Id } | { afterId: Id } } | null {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return null
  const next = [...rows]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  // Down the list it sits after the one now above it; up, before the one now below it.
  const body = to > from ? { afterId: next[to - 1]!.id } : { beforeId: next[to + 1]!.id }
  let digit = 0
  const renumbered = next.map((r) => (r.pinnedRank === null ? r : { ...r, pinnedRank: ++digit }))
  return { rows: renumbered, body }
}
