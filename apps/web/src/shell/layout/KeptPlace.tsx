import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { isFocusFree } from '../../platform/ui/focusFree'

/** What scrolls by itself on a page, or beside it, by the name it gives itself. */
const PART = 'data-keeps-place'
/** What a row's focus is on, and what a page is opened by. */
const OPENERS = ['data-handle-id', 'data-today-row', 'href'] as const

type Opener = { selector: string; nth: number }
type Place = {
  top: number
  parts: readonly { name: string; left: number; top: number }[]
  /** What had the focus: as a rule what the next page was opened by. */
  opener: Opener | null
}

/** How each visit to a page was left, by its place in the browser's history. */
const places = new Map<string, Place>()

/** How long a page may take to be as long as it was. */
const READ_MS = 10_000
/** How long it is held there: what comes late over it, or a page's own way to a part of it. */
const HELD_MS = 600

const MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

const partsNow = () => [...document.querySelectorAll<HTMLElement>(`[${PART}]`)]

function openerNow(main: HTMLElement): Opener | null {
  const active = document.activeElement
  if (!active || !main.contains(active)) return null
  const by = OPENERS.find((name) => active.hasAttribute(name))
  if (!by) return null
  const selector = `[${by}="${CSS.escape(active.getAttribute(by)!)}"]`
  return { selector, nth: [...main.querySelectorAll(selector)].indexOf(active) }
}

function placeNow(main: HTMLElement): Place {
  return {
    top: main.scrollTop,
    parts: partsNow()
      .filter((el) => el.scrollTop > 0 || el.scrollLeft > 0)
      .map((el) => ({ name: el.getAttribute(PART)!, left: el.scrollLeft, top: el.scrollTop })),
    opener: openerNow(main),
  }
}

/**
 * Back to a page returns to where it was left, and the focus to what it was left by; any other way
 * to it starts at the top. The page scrolls inside `main`, which the browser does not keep. First
 * in `main`: how the old page was left is read before the new one takes its place.
 */
export function KeptPlace() {
  const { key, pathname } = useLocation()
  const how = useNavigationType()
  const mark = useRef<HTMLSpanElement>(null)
  const shown = useRef<string | null>(null)
  useLayoutEffect(() => {
    const main = mark.current?.closest('main')
    if (!main) return
    // A panel or a filter changes the address in place: the page stays where it is.
    const isNew = shown.current !== pathname
    shown.current = pathname
    const back = isNew && how === 'POP' ? places.get(key) : undefined
    // A new note's first save gives it its address while it is written in: it is the same page.
    const isWritten = how === 'REPLACE' && main.contains(document.activeElement)
    if (isNew && !back && !isWritten) main.scrollTop = 0
    const stop = back && hold(main, back)
    return () => {
      stop?.()
      places.set(key, placeNow(main))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each visit has a key of its own.
  }, [key])
  return <span ref={mark} hidden />
}

/** Puts the page where it was as its parts come, until it is there for good or is moved. */
function hold(main: HTMLElement, place: Place): () => void {
  const began = performance.now()
  let there: number | null = null
  let frame = 0
  let isFocused = place.opener === null
  const put = () => {
    main.scrollTop = place.top
    let reached = main.scrollTop >= place.top - 1
    const parts = partsNow()
    for (const { name, left, top } of place.parts) {
      const el = parts.find((p) => p.getAttribute(PART) === name)
      if (!el) {
        reached = false
        continue
      }
      el.scrollLeft = left
      el.scrollTop = top
      if (el.scrollLeft < left - 1 || el.scrollTop < top - 1) reached = false
    }
    if (!isFocused && place.opener && isFocusFree(null)) {
      const el = main.querySelectorAll<HTMLElement>(place.opener.selector)[place.opener.nth]
      el?.focus({ preventScroll: true })
      isFocused = el !== undefined && document.activeElement === el
    }
    const now = performance.now()
    there = reached ? (there ?? now) : null
    if (there === null ? now - began < READ_MS : now - there < HELD_MS)
      frame = requestAnimationFrame(put)
    else stop()
  }
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const move of MOVES) document.removeEventListener(move, stop, true)
  }
  for (const move of MOVES) document.addEventListener(move, stop, { capture: true, passive: true })
  put()
  return stop
}
