/**
 * For a row that is about to leave its list: puts the focus on the row that takes its place, on the
 * last when it was the last, or on the head of the list's block when none is left. `on` is what of
 * a row has the focus.
 */
export function focusAfter(row: HTMLElement | null, on = 'a[href], button'): () => void {
  const list = row?.parentElement
  const at = list ? [...list.children].indexOf(row!) : 0
  const head = row?.closest('section, aside')?.querySelector<HTMLElement>('h2[tabindex]')
  const title = document.querySelector<HTMLElement>('main h1')
  return () => {
    // It may be there still.
    const left = list?.isConnected ? [...list.children].filter((r) => r !== row) : []
    // Nothing, once the page itself was left.
    const to =
      (left[at] ?? left.at(-1))?.querySelector<HTMLElement>(on) ??
      [head, title].find((h) => h?.isConnected)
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
