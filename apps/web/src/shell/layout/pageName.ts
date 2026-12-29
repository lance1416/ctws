/** Puts the focus on the page's name: of its two, a phone's and a desk's, the one drawn. */
export function focusPageName(): boolean {
  const name = [...document.querySelectorAll<HTMLElement>('main h1')].find(
    (h) => h.getClientRects().length > 0,
  )
  if (!name) return false
  if (!name.hasAttribute('tabindex')) name.tabIndex = -1
  name.focus({ preventScroll: true })
  return true
}
