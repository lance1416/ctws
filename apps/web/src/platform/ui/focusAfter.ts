/**
 * For a row that is about to leave its list: puts the focus on the row that takes its place, on the
 * last when it was the last, or on the head of the list's block when none is left; on Today's line of
 * what has nothing, where the block has gone too. `on` is what of a row has the focus.
 */
export function focusAfter(row: HTMLElement | null, on = 'a[href], button'): () => void {
  const list = row?.parentElement
  const at = list ? [...list.children].indexOf(row!) : 0
  const head = row?.closest('section, aside')?.querySelector<HTMLElement>('h2[tabindex]')
  return () => {
    // It may be there still.
    const left = list?.isConnected ? [...list.children].filter((r) => r !== row) : []
    const to =
      (left[at] ?? left.at(-1))?.querySelector<HTMLElement>(on) ??
      (head?.isConnected ? head : null) ??
      document.querySelector<HTMLElement>('main [data-nothing-today]') ??
      document.querySelector<HTMLElement>('main h1')
    to?.focus()
  }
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
