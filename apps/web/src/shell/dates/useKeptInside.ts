import { useLayoutEffect, useRef } from 'react'

/** The space left between a popover and the edge that would cut it off. */
const EDGE = 8

/**
 * Moves a popover left by as much as it would run past the right edge of the window, or of the box
 * that scrolls it: in a side pane the pane cuts it off, not the window. Never past the left edge.
 */
export function useKeptInside(open: boolean) {
  const popover = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = popover.current
    if (!open || !el) return
    const { left, right } = el.getBoundingClientRect()
    const edges = { left: 0, right: document.documentElement.clientWidth }
    for (let at = el.parentElement; at; at = at.parentElement) {
      if (getComputedStyle(at).overflowX === 'visible') continue
      const box = at.getBoundingClientRect()
      edges.left = Math.max(edges.left, box.left + at.clientLeft)
      edges.right = Math.min(edges.right, box.left + at.clientLeft + at.clientWidth)
    }
    const past = Math.min(right - (edges.right - EDGE), left - (edges.left + EDGE))
    if (past > 0) el.style.marginLeft = `${-past}px`
  }, [open])
  return popover
}
