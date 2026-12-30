import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/** How far down each visit to a page was, by its place in the browser's history. */
const places = new Map<string, number>()

/** Of each page as it is opened: goes before the page itself, which may then go to its own row. */
export function KeptPlace() {
  const { pathname } = useLocation()
  return <Place key={pathname} />
}

/**
 * Back to a page returns to the row it was left at; any other way to it starts at the top. The page
 * scrolls inside `main`, which the browser does not keep.
 */
function Place() {
  const { key } = useLocation()
  const how = useNavigationType()
  const mark = useRef<HTMLSpanElement>(null)
  const visit = useRef(key)
  const came = useRef(how)
  // A filter changes the address in place: the visit goes on under a new key.
  useLayoutEffect(() => {
    visit.current = key
  }, [key])
  useLayoutEffect(() => {
    const main = mark.current?.closest('main')
    if (!main) return
    const leave = () => void places.set(visit.current, main.scrollTop)
    // A new note's first save gives it its address while it is written in: it is the same page.
    if (came.current === 'REPLACE' && main.contains(document.activeElement)) return leave
    const to = came.current === 'POP' ? (places.get(visit.current) ?? 0) : 0
    main.scrollTop = to
    // The rows may still be on their way: again as the page grows, until it is there or moved.
    const grown = new MutationObserver(() => {
      main.scrollTop = to
      if (main.scrollTop >= to - 1) stop()
    })
    const moves = ['wheel', 'pointerdown', 'keydown'] as const
    const stop = () => {
      grown.disconnect()
      for (const move of moves) main.removeEventListener(move, stop)
    }
    if (main.scrollTop < to - 1) {
      grown.observe(main, { childList: true, subtree: true })
      for (const move of moves) main.addEventListener(move, stop, { passive: true })
    }
    return () => {
      stop()
      leave()
    }
  }, [])
  return <span ref={mark} hidden />
}
