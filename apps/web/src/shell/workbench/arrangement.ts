import type { CSSProperties } from 'react'
import type { WorkbenchPlace } from '../contract'

/** Every place on the workbench: the modules' and the shell's own. */
export type Place = WorkbenchPlace | 'pinnedLinks' | 'week'

/** The 1440 screen's order: two, three and four columns fill in it. */
const ORDER: readonly Place[] = [
  'now',
  'meetings',
  'awaiting',
  'pinnedLinks',
  'birthdays',
  'week',
  'reading',
]

/** How many columns and rows each place takes where they fill in by themselves. */
const SIZE: Record<Place, { across: 1 | 2; down: 1 | 2 }> = {
  now: { across: 2, down: 2 },
  pinnedLinks: { across: 2, down: 1 },
  week: { across: 2, down: 1 },
  meetings: { across: 1, down: 1 },
  awaiting: { across: 1, down: 1 },
  birthdays: { across: 1, down: 1 },
  reading: { across: 1, down: 1 },
}

/** Five and six columns have each place's cells said: [column, row]. */
const AT: Partial<Record<number, Record<Place, [string, string]>>> = {
  5: {
    now: ['1 / span 2', '1 / span 2'],
    meetings: ['3', '1'],
    awaiting: ['4', '1'],
    birthdays: ['5', '1'],
    pinnedLinks: ['3 / span 2', '2'],
    week: ['1 / span 4', '3'],
    reading: ['5', '2 / span 2'],
  },
  6: {
    now: ['1 / span 2', '1 / span 3'],
    pinnedLinks: ['3 / span 2', '1'],
    week: ['3 / span 2', '2 / span 2'],
    meetings: ['5', '1 / span 2'],
    awaiting: ['6', '1 / span 2'],
    birthdays: ['5', '3'],
    reading: ['6', '3'],
  },
}

/** What a team has of them, in order; its pinned links are a row of their own under the rest. */
const TEAM_ORDER: readonly Place[] = ['now', 'meetings', 'week', 'pinnedLinks']

/** A team's cells at each width: [column, row]. */
const TEAM_AT: Record<number, Partial<Record<Place, [string, string]>>> = {
  2: { now: ['1 / span 2', '1 / span 2'], meetings: ['1', '3'], week: ['2', '3'] },
  3: { now: ['1 / span 2', '1 / span 2'], meetings: ['3', '1'], week: ['3', '2'] },
  4: {
    now: ['1 / span 2', '1 / span 2'],
    meetings: ['3 / span 2', '1'],
    week: ['3 / span 2', '2'],
  },
  5: {
    now: ['1 / span 3', '1 / span 2'],
    meetings: ['4 / span 2', '1'],
    week: ['4 / span 2', '2'],
  },
  6: {
    now: ['1 / span 2', '1 / span 2'],
    meetings: ['3 / span 2', '1 / span 2'],
    week: ['5 / span 2', '1 / span 2'],
  },
}

/** Below this a row would not hold a widget's head and its first rows. */
const ROW_PX = 242
/** The row of the pinned links: it has nothing more to put in a higher one. */
const PINNED_LINKS_PX = 276
const GAP_PX = 12
/** The row the pinned links are in. */
const PINNED_LINKS_ROW: Record<number, number> = { 2: 4, 3: 3, 4: 2, 5: 2 }
const ROWS: Record<number, number> = { 2: 6, 3: 4, 4: 3, 5: 3 }

type Arrangement = {
  grid: CSSProperties
  /** `asTall`: as high as what it holds, for a place that counts no rows. */
  places: { place: Place; style: CSSProperties; asTall?: true }[]
}

function teamArrangement(across: number): Arrangement {
  const cells = TEAM_AT[across]!
  const rows = across === 2 ? 3 : 2
  return {
    grid: {
      gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))`,
      gridTemplateRows: `repeat(${rows}, minmax(${ROW_PX}px, 1fr)) auto`,
    },
    places: TEAM_ORDER.map((place) => {
      const at = cells[place]
      return at
        ? { place, style: { gridColumn: at[0], gridRow: at[1] } }
        : { place, style: { gridColumn: '1 / -1', gridRow: `${rows + 1}` }, asTall: true }
    }),
  }
}

/**
 * The places in order, each with where it goes, and the grid they go in. The rows share what the
 * window has left, none lower than a widget needs, and past that the page scrolls. One column is a
 * phone's: each place as tall as what it holds.
 */
export function arrangement(columns: number, isTeam = false): Arrangement {
  const order = isTeam ? TEAM_ORDER : ORDER
  if (columns <= 1)
    return {
      grid: { gridTemplateColumns: 'minmax(0, 1fr)' },
      places: order.map((place) => ({ place, style: {} })),
    }
  const across = Math.min(columns, 6)
  if (isTeam) return teamArrangement(across)
  const cells = AT[across]
  const places = ORDER.map((place) => {
    if (cells) {
      const [gridColumn, gridRow] = cells[place]
      return { place, style: { gridColumn, gridRow } }
    }
    const size = SIZE[place]
    return {
      place,
      style: { gridColumn: `span ${size.across}`, gridRow: `span ${size.down}` },
    }
  })
  const row = `minmax(${ROW_PX}px, 1fr)`
  // Six columns: the pinned links at their height, and the two on the right half the page each.
  const rows =
    across === 6
      ? [`${PINNED_LINKS_PX}px`, `calc(50% - ${PINNED_LINKS_PX + GAP_PX / 2}px)`, 'minmax(0, 1fr)']
      : Array.from({ length: ROWS[across]! }, (_, i) =>
          i + 1 === PINNED_LINKS_ROW[across] ? `${PINNED_LINKS_PX}px` : row,
        )
  return {
    grid: {
      gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))`,
      gridTemplateRows: rows.join(' '),
      gridAutoFlow: 'row dense',
      minHeight:
        across === 6
          ? // Room for two halves, and for the week under the pinned links.
            PINNED_LINKS_PX * 2 + GAP_PX
          : (ROWS[across]! - 1) * (ROW_PX + GAP_PX) + PINNED_LINKS_PX,
    },
    places,
  }
}
