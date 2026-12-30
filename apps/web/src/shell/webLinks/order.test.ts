import { describe, expect, it } from 'vitest'
import { moveRow } from './order'

const rows = [
  { id: 'repo', pinnedRank: 1 },
  { id: 'art', pinnedRank: 2 },
  { id: 'spec', pinnedRank: 3 },
  { id: 'notes', pinnedRank: null },
] as never as { id: never; pinnedRank: number | null }[]

const ids = (r: { id: unknown }[]) => r.map((x) => x.id)

describe('moveRow', () => {
  it('up a place sits before the one now below it, the pins numbered in the new order', () => {
    const moved = moveRow(rows, 2, 1)!
    expect(ids(moved.rows)).toEqual(['repo', 'spec', 'art', 'notes'])
    expect(moved.rows.map((r) => r.pinnedRank)).toEqual([1, 2, 3, null])
    expect(moved.body).toEqual({ beforeId: 'art' })
  })

  it('down a place sits after the one now above it; an unpinned row stays unpinned', () => {
    const moved = moveRow(rows, 0, 3)!
    expect(ids(moved.rows)).toEqual(['art', 'spec', 'notes', 'repo'])
    expect(moved.rows.map((r) => r.pinnedRank)).toEqual([1, 2, null, 3])
    expect(moved.body).toEqual({ afterId: 'notes' })
  })

  it('does not move past either end, or to where it is', () => {
    expect(moveRow(rows, 0, -1)).toBeNull()
    expect(moveRow(rows, 3, 4)).toBeNull()
    expect(moveRow(rows, 1, 1)).toBeNull()
  })
})
