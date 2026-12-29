/**
 * For a row that is about to leave its list: puts the focus on the row that takes its place, on the
 * last when it was the last, or on the head of the list's block when none is left. `on` is what of
 * a row has the focus.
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
      (head?.isConnected ? head : document.querySelector<HTMLElement>('main h1'))
    to?.focus()
  }
}
