import { useEffect, type RefObject } from 'react'

/** What goes on saying things while a sheet is up, and what closes it. */
const STAYS = '[role="status"], [aria-live], [data-detail-backdrop]'

const made = new Set<Element>()

/** A sheet on its way out: the page takes the focus again at once, before React has said so. */
export function wake() {
  for (const el of made) el.removeAttribute('inert')
  made.clear()
}

/**
 * While `on`, a phone's sheet is all there is: everything that was on the page beside it is inert,
 * save what matches `keep` too (the tab bar, under a sheet that stops above it). What opens later,
 * a dialog of the sheet's own, is not.
 */
export function useInertBehind(panel: RefObject<Element | null>, on: boolean, keep?: string) {
  useEffect(() => {
    if (!on) return
    const stays = keep ? `${STAYS}, ${keep}` : STAYS
    for (let at = panel.current; at && at !== document.body; at = at.parentElement)
      for (const beside of at.parentElement?.children ?? []) {
        if (beside === at || beside.hasAttribute('inert') || beside.matches(stays)) continue
        beside.setAttribute('inert', '')
        made.add(beside)
      }
    return wake
  }, [panel, on, keep])
}

/**
 * The keyboard is never left on a control the panel covers (WCAG 2.4.11): Tab to one closes the
 * panel, and the control has the focus. Not while `close` is null.
 */
export function useCloseWhenCovered(panel: RefObject<Element | null>, close: (() => void) | null) {
  useEffect(() => {
    if (!close) return
    let tabbed = false
    const listening = new AbortController()
    const on = { capture: true, signal: listening.signal }
    document.addEventListener('keydown', (e) => (tabbed = e.key === 'Tab'), on)
    document.addEventListener('pointerdown', () => (tabbed = false), on)
    document.addEventListener(
      'focusin',
      (e) => {
        const at = e.target
        const over = panel.current
        if (!tabbed || !over || !(at instanceof HTMLElement) || over.contains(at)) return
        const a = at.getBoundingClientRect()
        if (!over.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2))) return
        tabbed = false
        close()
        // Closing gives the focus back to what opened the panel, some a frame later: it is here
        // that the keyboard is.
        requestAnimationFrame(() => requestAnimationFrame(() => at.focus()))
      },
      on,
    )
    return () => listening.abort()
  })
}
