import { useLayoutEffect, useState, type RefObject } from 'react'

/** The narrowest a content column may be, and the most a page has. */
const COLUMN_MIN = 360
const COLUMNS_MAX = 6
/** Between two columns: `gap-3`. */
const COLUMN_GAP = 12

/** How many columns of at least 360 fit across `width`: from one up to six. */
export function columnsIn(width: number): number {
  const fit = Math.floor((width + COLUMN_GAP) / (COLUMN_MIN + COLUMN_GAP))
  return Math.min(COLUMNS_MAX, Math.max(1, fit))
}

/**
 * How many content columns the element is wide enough for, kept current as it is resized: 3 on the
 * 1440 screen, 4 at 1920, 6 on the 2560 one. Below the desk width the page is one column whatever
 * this says; that is the stylesheet's to decide.
 */
export function useColumns(ref: RefObject<HTMLElement | null>): number {
  const [count, setCount] = useState(3)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setCount(columnsIn(el.clientWidth))
    measure()
    // Not in the unit tests' DOM; the first measure stands.
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return count
}

/**
 * A page's columns between its main blocks and the ones beside them: the main ones take half, two
 * at least; the others take the rest. With two columns or fewer the main ones take the whole row
 * and the others go under them, as many across.
 */
export function splitColumns(columns: number): { main: number; side: number } {
  const main = Math.min(columns, Math.max(2, Math.ceil(columns / 2)))
  return { main, side: columns > main ? columns - main : columns }
}

/**
 * The blocks beside the main ones, in order, across `columns`: one a column while they last, and
 * any left over under the last column's. A
 * column left without a block is not returned.
 */
export function inColumns<T>(blocks: readonly T[], columns: number): T[][] {
  const each = Math.floor(blocks.length / columns)
  const over = blocks.length % columns
  const out: T[][] = []
  let from = 0
  for (let i = 0; i < columns; i++) {
    const n =
      blocks.length <= columns ? (i < blocks.length ? 1 : 0) : each + (i >= columns - over ? 1 : 0)
    if (n > 0) out.push(blocks.slice(from, from + n))
    from += n
  }
  return out
}

/**
 * The least width of a column of days in the mono face: `least` rem, or its longest word where a
 * day of another year ("Dec 27, 2026") needs more. The same for every row, so they line up.
 */
export const dayColumn = (days: readonly string[], least: number): { minWidth: string } => ({
  minWidth: `max(${least}rem, ${Math.max(0, ...days.map((d) => d.length))}ch)`,
})
