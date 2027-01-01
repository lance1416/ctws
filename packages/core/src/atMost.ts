/** What of an `AbortSignal` this reads: the server's and the browser's are typed apart. */
type Signal = {
  readonly aborted: boolean
  addEventListener(type: 'abort', listener: () => void): void
  removeEventListener(type: 'abort', listener: () => void): void
}

/**
 * Runs at most `places` pieces of work at a time, the rest in the order they came. One given up
 * before its turn is null and takes no place.
 */
export function atMost(places: number) {
  let free = places
  const waiting = new Set<() => void>()

  const turn = (signal: Signal) =>
    new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false)
      if (free > 0) {
        free--
        return resolve(true)
      }
      const start = () => {
        signal.removeEventListener('abort', giveUp)
        resolve(true)
      }
      const giveUp = () => {
        signal.removeEventListener('abort', giveUp)
        waiting.delete(start)
        resolve(false)
      }
      waiting.add(start)
      signal.addEventListener('abort', giveUp)
    })

  return async <T>(signal: Signal, work: () => Promise<T>): Promise<T | null> => {
    if (!(await turn(signal))) return null
    try {
      return await work()
    } finally {
      // The place goes to the next in line, or is free.
      const [next] = waiting
      if (next) {
        waiting.delete(next)
        next()
      } else free++
    }
  }
}
