import { useEffect, useRef } from 'react'
import { useLeaving } from '../http/leaving'

/**
 * Saves what is written in a box once: as it is finished, as the box goes from the page, and as the
 * page itself goes. Only what differs from what it was opened on, or from what was last sent, is
 * saved: a box opened and left writes nothing over what is there by then.
 *
 * Returns what finishes the box: with a value, that one is saved; with null (Esc), none is.
 */
export function useSaveOnce<V>({
  now,
  isSame,
  onSave,
}: {
  /** What is in the box. */
  now: V
  isSame: (next: V, was: V) => boolean
  /** `going`: the page is. */
  onSave: (next: V, going: boolean) => void
}): (last: V | null) => void {
  const sent = useRef(now)
  const finished = useRef(false)
  const save = (next: V, going = false) => {
    if (finished.current || isSame(next, sent.current)) return
    sent.current = next
    onSave(next, going)
  }
  const leave = useRef(() => {})
  leave.current = () => save(now)
  useEffect(() => () => leave.current(), [])
  useLeaving((going) => {
    if (going) save(now, true)
  })
  return (last) => {
    if (last !== null) save(last)
    finished.current = true
  }
}

/** Whether a box that says it lost the focus still has it: the window lost it, not the box. */
export const isStillIn = (box: HTMLElement) => document.activeElement === box
