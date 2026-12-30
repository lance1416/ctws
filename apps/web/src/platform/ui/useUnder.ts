import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Between what a panel opens from and it, and between it and the window's edges. */
const GAP = 6
/** Room enough for a list of what is typed: with this much below, it stays there as it changes. */
const ENOUGH = 240
export const EDGE = 8

/** Where the window ends for a panel: at the bar along its foot, which lies over panes and sheets. */
export function floorOf(): number {
  const bars = [...document.querySelectorAll('[data-foot]')].map((b) => b.getBoundingClientRect())
  return Math.min(window.innerHeight, ...bars.filter((b) => b.height > 0).map((b) => b.top))
}

/**
 * Places an open panel by what it opens from, over the page: a block, list or pane that scrolls or
 * cuts off what runs past it would cut off a panel placed inside it. Below where there is room,
 * else above, else beside it, and always whole in the window. The panel is `fixed top-0 left-0`;
 * one that can be taller than a low window is `max-h-(--room) overflow-y-auto`, and a list under a
 * field still typed in `max-h-(--free)`: as tall as the window lets it be without covering that.
 */
export function useUnder<T extends HTMLElement>(
  at: RefObject<HTMLElement | null>,
  open: boolean,
  {
    side,
    match = false,
    moved,
    past,
  }: {
    /** Which edges are in line. */
    side: 'left' | 'right'
    /** As wide as what it opens from. */
    match?: boolean
    /** Changes when what it opens from has moved in the page: the caret, along a line. */
    moved?: unknown
    /** A line under what it opens from that is to stay in sight: below means below this too. */
    past?: RefObject<HTMLElement | null>
  },
) {
  const panel = useRef<T>(null)
  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el) return
    const place = () => {
      const from = at.current?.getBoundingClientRect()
      if (!from) return
      const floor = floorOf()
      el.style.setProperty('--room', `${floor - 2 * EDGE}px`)
      const under = floor - EDGE - from.bottom - GAP
      const over = from.top - GAP - EDGE
      const free = under >= ENOUGH ? under : Math.max(under, over)
      el.style.setProperty('--free', `${free}px`)
      if (match) el.style.width = `${from.width}px`
      const { width, height } = el.getBoundingClientRect()
      const below = Math.max(from.bottom, past?.current?.getBoundingClientRect().bottom ?? 0) + GAP
      const above = from.top - GAP - height
      const lowest = floor - EDGE - height
      const furthest = document.documentElement.clientWidth - EDGE - width
      let left = side === 'left' ? from.left : from.right - width
      let top = below <= lowest ? below : above >= EDGE && above <= lowest ? above : null
      if (top === null) {
        top = Math.min(from.top, lowest)
        const before = from.left - GAP - width
        const after = from.right + GAP
        if (before >= EDGE) left = before
        else if (after <= furthest) left = after
      }
      top = Math.max(EDGE, top)
      left = Math.max(EDGE, Math.min(left, furthest))
      el.style.top = `${top}px`
      el.style.left = `${left}px`
      // Inside something moved by a transform, `fixed` counts from it and not from the window.
      const now = el.getBoundingClientRect()
      if (Math.abs(now.top - top) > 0.5) el.style.top = `${2 * top - now.top}px`
      if (Math.abs(now.left - left) > 0.5) el.style.left = `${2 * left - now.left}px`
    }
    place()
    // What it holds can grow (a month of six weeks), and the page can move under it.
    const sized = new ResizeObserver(place)
    sized.observe(el)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      sized.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [at, open, side, match, moved, past])
  return panel
}
