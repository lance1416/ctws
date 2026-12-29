import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/** How far down each visit to a list was, by its place in the browser's history. */
const places = new Map<string, number>()

/**
 * Back to a list returns to the row it was left at; any other way to it, and what is opened from
 * it, starts at the top. The page scrolls inside `main`, which the browser does not keep.
 */
export function useKeptPlace(page: RefObject<HTMLElement | null>) {
  const { key } = useLocation()
  const how = useNavigationType()
  const visit = useRef(key)
  const back = useRef(how === 'POP')
  // A filter changes the address in place: the visit goes on under a new key.
  useLayoutEffect(() => {
    visit.current = key
  }, [key])
  useLayoutEffect(() => {
    const el = page.current
    const main = el?.closest('main')
    if (!el || !main) return
    const to = back.current ? (places.get(visit.current) ?? 0) : 0
    main.scrollTop = to
    // The rows may still be on their way: again as the page grows, until it is there or moved.
    const grown =
      typeof ResizeObserver === 'undefined' || main.scrollTop >= to - 1
        ? null
        : new ResizeObserver(() => {
            main.scrollTop = to
            if (main.scrollTop >= to - 1) stop()
          })
    const stop = () => {
      grown?.disconnect()
      main.removeEventListener('wheel', stop)
      main.removeEventListener('touchstart', stop)
      main.removeEventListener('keydown', stop)
    }
    if (grown) {
      grown.observe(el)
      main.addEventListener('wheel', stop, { passive: true })
      main.addEventListener('touchstart', stop, { passive: true })
      main.addEventListener('keydown', stop)
    }
    return () => {
      stop()
      places.set(visit.current, main.scrollTop)
      main.scrollTop = 0
    }
  }, [page])
}
