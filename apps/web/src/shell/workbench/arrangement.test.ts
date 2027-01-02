import { describe, expect, it } from 'vitest'
import { arrangement } from './arrangement'

const at = (columns: number) =>
  Object.fromEntries(arrangement(columns).places.map((p) => [p.place, p.style]))

/** The cells a width's places take, by dense auto placement or as said. */
const area = (columns: number) =>
  Object.values(at(columns)).reduce((sum, style) => {
    const span = (v: unknown) => Number(/span (\d)/.exec(String(v))?.[1] ?? 1)
    return sum + span(style.gridColumn) * span(style.gridRow)
  }, 0)

describe('the workbench arrangement', () => {
  it('holds the seven that are built, and fills every width', () => {
    for (const columns of [1, 2, 3, 4, 5, 6])
      expect(arrangement(columns).places.map((p) => p.place)).toEqual([
        'now',
        'meetings',
        'awaiting',
        'pinnedLinks',
        'birthdays',
        'week',
        'reading',
      ])
    // Rows times columns: no cell is left over.
    for (const [columns, rows] of [
      [2, 6],
      [3, 4],
      [4, 3],
      [5, 3],
      [6, 3],
    ])
      expect(area(columns!), `${columns} columns`).toBe(columns! * rows!)
  })

  it('gives the row of pinned links its own height, and the others a share', () => {
    expect(arrangement(3).grid.gridTemplateRows).toBe(
      'minmax(242px, 1fr) minmax(242px, 1fr) 276px minmax(242px, 1fr)',
    )
    expect(arrangement(5).grid.gridTemplateRows).toBe('minmax(242px, 1fr) 276px minmax(242px, 1fr)')
  })

  it('holds the four of a team, and fills every width with them', () => {
    for (const columns of [1, 2, 3, 4, 5, 6])
      expect(arrangement(columns, true).places.map((p) => p.place)).toEqual([
        'now',
        'meetings',
        'week',
        'pinnedLinks',
      ])
    for (const columns of [2, 3, 4, 5, 6]) {
      const places = arrangement(columns, true).places
      // Each cell over the links has one place in it.
      const taken = places.flatMap(({ place, style }) => {
        if (place === 'pinnedLinks') return []
        const lines = (v: unknown) => {
          const [, from, , span] = /^(\d)( \/ span (\d))?$/.exec(String(v))!
          return Array.from({ length: Number(span ?? 1) }, (_, i) => Number(from) + i)
        }
        return lines(style.gridRow).flatMap((r) => lines(style.gridColumn).map((c) => `${r}:${c}`))
      })
      const rows = columns === 2 ? 3 : 2
      const all = Array.from({ length: rows }, (_, r) =>
        Array.from({ length: columns }, (_, c) => `${r + 1}:${c + 1}`),
      ).flat()
      expect(taken.toSorted(), `${columns} columns`).toEqual(all)
      expect(places.at(-1), `${columns} columns`).toEqual({
        place: 'pinnedLinks',
        style: { gridColumn: '1 / -1', gridRow: `${rows + 1}` },
        asTall: true,
      })
    }
  })
})
