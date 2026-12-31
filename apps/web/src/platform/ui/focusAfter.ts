import { isFocusFree } from './focusFree'

/**
 * For a row that is about to leave its list: puts the focus on the row that takes its place, on the
 * last when it was the last, or on the head of the list's block when none is left; on Today's line of
 * what has nothing, where the block has gone too. `on` is what of a row has the focus.
 */
export function focusAfter(row: HTMLElement | null, on = 'a[href], button'): () => void {
  const list = row?.parentElement
  const at = list ? [...list.children].indexOf(row!) : 0
  const head = row?.closest('section, aside')?.querySelector<HTMLElement>('h2[tabindex]')
  const title = pageTitle()
  return () => {
    // It may be there still.
    const left = list?.isConnected ? [...list.children].filter((r) => r !== row) : []
    // Nothing, once the page itself was left.
    const to =
      (left[at] ?? left.at(-1))?.querySelector<HTMLElement>(on) ??
      (head?.isConnected ? head : null) ??
      nothingLine() ??
      (title?.isConnected ? title : null)
    // A press leaves the page where it is; with the keys, what has the focus comes in sight.
    to?.focus({ preventScroll: document.documentElement.dataset.input === 'pointer' })
    if (head && to === head) whenGone(head)
  }
}

/** The page's name as it is drawn: an area's page has one for a phone and one for a desk. */
export const pageTitle = (): HTMLElement | null => {
  const names = [...document.querySelectorAll<HTMLElement>('main h1')]
  return names.find((h) => h.offsetParent !== null) ?? names[0] ?? null
}

/**
 * The same for a row that goes once a save is answered: not from what the person has gone on to by
 * then, the Undo of it or a field.
 */
export function focusAfterSaved(row: HTMLElement | null, on?: string): () => void {
  const go = focusAfter(row, on)
  return () => {
    if (isFocusFree(null) || row?.contains(document.activeElement)) go()
  }
}

const nothingLine = () => document.querySelector<HTMLElement>('main [data-nothing-today]')

/**
 * A block emptied by its last row may leave a moment after the row does, and its head, with the
 * focus, too: the focus goes on to Today's line, unless something else is pressed or focused first.
 */
function whenGone(head: HTMLElement): void {
  const main = head.closest('main')
  if (!main) return
  const over = new AbortController()
  const seen = new MutationObserver(() => {
    const line = nothingLine()
    if (head.isConnected || !line) return
    over.abort()
    line.focus()
  })
  over.signal.addEventListener('abort', () => seen.disconnect())
  for (const type of ['focusin', 'pointerdown', 'keydown'])
    document.addEventListener(type, () => over.abort(), { signal: over.signal, capture: true })
  seen.observe(main, { childList: true, subtree: true })
}

/**
 * Puts the focus on the name of the first of these blocks that the page has, else on the page's
 * own: for an action that empties the list it was asked from.
 */
export function focusBlock(...titles: readonly string[]): void {
  const heads = titles.map((t) => `main section[aria-label="${t}"] h2`)
  const head = [...heads, 'main h1']
    .map((h) => document.querySelector<HTMLElement>(h))
    .find(Boolean)
  head?.focus()
}
