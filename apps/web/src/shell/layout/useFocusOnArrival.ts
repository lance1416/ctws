import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { focusPageName } from './pageName'
import { isFocusFree } from '../../platform/ui/focusFree'

/** How long a new page may still be drawn, a stand-in's name giving way to its own. */
const DRAWN_MS = 3000

/**
 * What was pressed to go on often goes with its page: a form's Save, a row. The focus would then be
 * on nothing, and Tab start again from the top bar: it is put on the new page's name instead, once
 * that is drawn, unless something has it by then.
 */
export function useFocusOnArrival(): void {
  const { pathname } = useLocation()
  const was = useRef(pathname)
  useEffect(() => {
    if (was.current === pathname) return
    was.current = pathname
    const land = () => {
      if (!isFocusFree(null) || document.activeElement?.matches('main h1')) return
      focusPageName()
    }
    land()
    const drawn = new MutationObserver(land)
    drawn.observe(document.body, { childList: true, subtree: true })
    const timer = setTimeout(() => drawn.disconnect(), DRAWN_MS)
    return () => {
      clearTimeout(timer)
      drawn.disconnect()
    }
  }, [pathname])
}
