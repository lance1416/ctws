import type { TaskId } from '@ctws/contracts'
import { useSyncExternalStore } from 'react'

/** How long the next one of a repeating task is tinted once it appears. */
const TINT_MS = 1500

let fresh: TaskId | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of listeners) l()
}

/** The next one a finish just made: it is tinted where it appears, for a moment. */
export function markFresh(id: TaskId) {
  fresh = id
  clearTimeout(timer)
  timer = setTimeout(() => {
    fresh = null
    tell()
  }, TINT_MS)
  tell()
}

/** Whether `id` is the next one just made. */
export function useFresh(id: string): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => fresh === id,
  )
}
