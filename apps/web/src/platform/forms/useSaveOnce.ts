import { useEffect, useRef } from 'react'
import { useLeaving } from '../http/leaving'
import { useUnsavedText } from '../ui/unsavedText'

/**
 * Saves what is written in a box once: as it is finished, as the box goes from the page, and as the
 * page itself goes. Only what differs from what it was opened on, or from what was last sent, is
 * saved: a box opened and left writes nothing over what is there by then.
 *
 * Returns what finishes the box: with a value, that one is saved; with null (Esc), none is.
 */
export function useSaveOnce<V>({
  now,
  from = now,
  isSame,
  onSave,
}: {
  /** What is in the box. */
  now: V
  /** What the server had as the box was opened, where that is not what the box opened on. */
  from?: V
  isSame: (next: V, was: V) => boolean
  /** `going`: the page is. `was`: what the server had, or is to have, before it. */
  onSave: (next: V, going: boolean, was: V) => void
}): (last: V | null) => void {
  const sent = useRef(now)
  const was = useRef(from)
  const finished = useRef(false)
  const save = (next: V, going = false) => {
    if (finished.current || isSame(next, sent.current)) return
    const before = was.current
    sent.current = was.current = next
    onSave(next, going, before)
  }
  useUnsavedText(() =>
    finished.current || typeof now !== 'string' || isSame(now, sent.current) ? null : [now],
  )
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
