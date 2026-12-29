import { useEffect } from 'react'
import { keyDone } from '../editor/focused'

/** What has an Esc of its own: a field, or a layer drawn in or over the page. */
const OWN_ESC =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'

/**
 * A panel lies over a page that stays usable, so Esc closes it from the page too; from inside it,
 * the panel's own handler answers first. Not while `close` is null.
 */
export function useEscFromPage(close: (() => void) | null) {
  useEffect(() => {
    if (!close) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || keyDone(e) || !(e.target instanceof Element)) return
      if (e.target !== document.body && !e.target.closest('main')) return
      if (e.target.closest(OWN_ESC)) return
      e.preventDefault()
      close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })
}
