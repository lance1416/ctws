/**
 * The control last pressed with a pointer. Safari on macOS does not focus a button that is
 * clicked, so a layer opened by a click would find <body> focused and have nothing to give focus
 * back to; the press itself says where it came from.
 */
let pressed: { el: Element; at: number } | null = null
if (typeof document !== 'undefined')
  document.addEventListener(
    'pointerdown',
    (e) => {
      const el =
        e.target instanceof Element ? e.target.closest('button, a[href], [role="button"]') : null
      pressed = el ? { el, at: performance.now() } : null
    },
    true,
  )

/**
 * What opened a layer: the focused control, or the one just pressed when focus stayed on <body>.
 * For a menu's item, which goes with its menu, the button the menu is named after.
 */
export function openerNow(): Element | null {
  const active = document.activeElement
  if (!active || active === document.body)
    return pressed && performance.now() - pressed.at < 1000 ? pressed.el : active
  const button = active.closest('[role="menu"]')?.getAttribute('aria-labelledby')
  return (button && document.getElementById(button)) || active
}
