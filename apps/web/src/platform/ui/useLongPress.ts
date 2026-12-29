import { useRef, type MouseEvent, type PointerEvent } from 'react'
import { isOwnPress } from './ownPress'

/**
 * Held half a second, on a phone: what `onPress` opens (a message's menu, a row's). A move cancels
 * it, as a scroll does, and the finger let go after it presses nothing. One timer for the page: one
 * finger holds one thing at a time.
 */
export function useLongPress() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const held = useRef(false)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  return (onPress: () => void) => ({
    onPointerDown: (e: PointerEvent) => {
      held.current = false
      if (e.pointerType === 'mouse' || !isOwnPress(e)) return
      stop()
      timer.current = setTimeout(() => {
        timer.current = null
        held.current = true
        onPress()
      }, 500)
    },
    onPointerUp: stop,
    onPointerMove: stop,
    onPointerCancel: stop,
    onClickCapture: (e: MouseEvent) => {
      if (!held.current || !e.currentTarget.contains(e.target as Node)) return
      held.current = false
      e.preventDefault()
      e.stopPropagation()
    },
    // The browser's own menu for a held finger stands down.
    onContextMenu: (e: MouseEvent) => e.preventDefault(),
  })
}
