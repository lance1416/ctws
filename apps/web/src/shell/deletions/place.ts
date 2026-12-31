import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { pageTitle } from '../../platform/ui/focusAfter'
import { isFocusFree } from '../../platform/ui/focusFree'

type Place = { pathname: string; to: string }

let here: Place = { pathname: '', to: '' }
const next = new Set<(at: Place) => void>()

/** The page on show. */
export const placeNow = (): Place => here
/** Runs once the next page is on show. */
export const onNextPlace = (run: (at: Place) => void): void => void next.add(run)

/** Follows which page is on show, for an Undo that comes after its own page has gone. */
export function useFollowPlace(): void {
  const { pathname, search, hash } = useLocation()
  useEffect(() => {
    const to = `${pathname}${search}${hash}`
    if (to === here.to) return
    here = { pathname, to }
    const waiting = [...next]
    next.clear()
    for (const run of waiting) run(here)
  }, [pathname, search, hash])
}

/** How long a page may take to come. */
const READ_MS = 10_000

/**
 * Puts the focus on the page's name once it is there, or on what `find` finds, unless the person
 * goes on first.
 */
export function focusOnceThere(find: () => HTMLElement | null = pageTitle): void {
  const over = new AbortController()
  // What a question gave the focus back to as it closed: nobody chose it.
  const leftOver = document.activeElement
  // Again at each change: the page may be drawn anew on its way, and what had the focus go with it.
  const take = () => {
    if (document.querySelector('[data-deleted-notice]')) return
    const to = find()
    // One drawn while the thing is read cannot take it.
    if (!to?.hasAttribute('tabindex') || to === document.activeElement) return
    if (isFocusFree(null) || document.activeElement === leftOver) to.focus()
  }
  const seen = new MutationObserver(take)
  over.signal.addEventListener('abort', () => seen.disconnect())
  setTimeout(() => over.abort(), READ_MS)
  for (const type of ['pointerdown', 'keydown'])
    document.addEventListener(type, () => over.abort(), { signal: over.signal, capture: true })
  // `style` too: what is drawn while a part of it still loads is shown by that alone.
  seen.observe(document.body, { childList: true, subtree: true, attributeFilter: ['style'] })
  take()
}
