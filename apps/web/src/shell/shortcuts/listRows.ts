import { isTypingTarget } from '../../platform/keyboard/keys'

/** A task's row, by what in it takes the focus; and a row of an area's list, by what opens it. */
const OPENS = '[data-handle-id], [data-today-row]'
const LISTED = '[data-area-list] :is([role="row"], li)'
/** Beside or over the page, with keys of its own. */
const LAYER = '[role="dialog"], [aria-label="Inspector"]'

type Row = { row: Element; opens: HTMLElement }

/** The page's rows, in the order they are read. */
function rowsNow(): Row[] {
  const main = document.querySelector('main')
  if (!main) return []
  return [...main.querySelectorAll<HTMLElement>(`${OPENS}, ${LISTED}`)].flatMap((el) => {
    if (el.closest(LAYER) || el.getClientRects().length === 0) return []
    if (el.matches(OPENS)) return [{ row: el.closest('li') ?? el, opens: el }]
    const opens = el.querySelector(OPENS) ? null : el.querySelector<HTMLElement>('a[href]')
    return opens ? [{ row: el, opens }] : []
  })
}

/**
 * Moves the focus along the page's list: from a row to the one after or before it; from nowhere in
 * it, J goes to the first. The arrows move only from a row, and scroll the page otherwise. False
 * when the press is not the list's.
 */
export function stepInList(e: KeyboardEvent, by: 1 | -1): false | undefined {
  const active = document.activeElement
  if (isTypingTarget(e.target) || active?.closest(LAYER)) return false
  const rows = rowsNow()
  const at = rows.findLastIndex(({ row }) => row.contains(active))
  if (at < 0 ? e.key !== 'j' : e.key.startsWith('Arrow') && rows[at]!.opens !== active) return false
  const next = rows[at + by]
  // At the end it stays, and the page with it.
  if (!next) return rows.length === 0 ? false : undefined
  next.opens.focus()
  return undefined
}
