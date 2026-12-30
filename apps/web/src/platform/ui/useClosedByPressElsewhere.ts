import { useEffect, useRef } from 'react'

/** A row swiped open is put away by a press anywhere else, or its name stays out of sight. */
export function useClosedByPressElsewhere<T extends HTMLElement>(open: boolean, close: () => void) {
  const row = useRef<T>(null)
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!row.current?.contains(e.target as Node)) latest.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])
  return row
}
