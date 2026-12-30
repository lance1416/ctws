import { isFocusFree } from './focusFree'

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

/** What opened a layer, asked as the layer closes: null when nothing of it is on the page. */
export type Opener = () => Element | null

/** What opened each sheet, by its panel: a sheet's row can go with it as it opens the next. */
const openedBy = new WeakMap<Element, Opener>()

export function sheetOpenedBy(panel: Element | null, opener: Opener): void {
  if (panel) openedBy.set(panel, opener)
}

/**
 * What opens a layer: the focused control, or the one just pressed when focus stayed on <body>.
 * For a menu's item, which goes with its menu, the button the menu is named after; for a row of a
 * sheet that has gone, what opened the sheet.
 */
export function openerNow(): Opener {
  const active = document.activeElement
  const el =
    !active || active === document.body
      ? pressed && performance.now() - pressed.at < 1000
        ? pressed.el
        : null
      : outOfMenus(active)
  const sheet = el?.closest('[data-bottom-sheet]')
  const before = sheet && openedBy.get(sheet)
  return () => (el?.isConnected ? el : (before?.() ?? null))
}

/** `el`, or for a menu's item the button of the outermost menu it is in. */
function outOfMenus(el: Element): Element {
  const button = buttonOf(el.closest('[role="menu"]'))
  return button ? outOfMenus(button) : el
}

/** The button a menu is named after. */
export function buttonOf(menu: Element | null | undefined): HTMLElement | null {
  const id = menu?.getAttribute('aria-labelledby')
  return id ? document.getElementById(id) : null
}

/** A finger is on the glass, or was a moment ago: the browser's mousedown for it is still to come. */
let isTouching = false
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => (isTouching = e.pointerType === 'touch'), true)
  document.addEventListener('mousedown', () => (isTouching = false), true)
}

const CONTROL = 'a[href], button, input, textarea, select, [contenteditable="true"], [tabindex="0"]'

/**
 * Gives the focus back to `el` as a layer closes, unless something has it; the page stays put. A
 * layer closes as the finger comes down beside it, and the tap's own mousedown, on nothing, comes
 * once it is up: that does not take the focus away again.
 */
export function giveBack(el: Element | null | undefined): void {
  if (!(el instanceof HTMLElement)) return
  // A layer under the one that closed takes the focus on itself, for want of a control.
  const active = document.activeElement
  const isOnLayer = active?.matches('[role="dialog"]') && active.contains(el)
  if (!isOnLayer && !isFocusFree(null)) return
  el.focus({ preventScroll: true })
  if (!isTouching) return
  const tap = new AbortController()
  const on = { capture: true, signal: tap.signal }
  document.addEventListener('pointerdown', () => tap.abort(), on)
  document.addEventListener(
    'mousedown',
    (e) => {
      tap.abort()
      if (!(e.target instanceof Element && e.target.closest(CONTROL))) e.preventDefault()
    },
    on,
  )
}
