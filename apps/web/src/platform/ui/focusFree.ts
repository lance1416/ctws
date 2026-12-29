/**
 * Whether something drawn late, at `el`, may take the focus: nothing has it, or only the page's
 * name, which is given it for want of anything better, or only what is behind
 * the layer it is in (full screen), which cannot be used. A field or a menu opened meanwhile keeps
 * it.
 */
export function isFocusFree(el: Element | null): boolean {
  const active = document.activeElement
  const layer = el?.closest('[role="dialog"]')
  return (
    active === null ||
    active === document.body ||
    active.matches('main h1') ||
    (layer != null && !layer.contains(active))
  )
}
