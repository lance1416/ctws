import { pictureFrom } from '../../platform/images'
import { type Allow, fetchOutside, IMAGE } from '../../platform/outbound/fetch'

/**
 * The picture at an address, made anew as WebP; null for every way of failing. It is fetched
 * because a person pressed for it, and the address is someone else's: nothing is kept, and who
 * asks can give up with `signal`.
 */
export type OutsidePictures = (url: string, signal: AbortSignal) => Promise<Buffer | null>

/** More than a card's picture may have: these are photos, and someone is waiting to see them. */
export const PICTURE_MAX_BYTES = 5 * 1024 * 1024
const BUDGET_MS = 5000
/** At one time, for the whole server: each may hold a large picture in memory. */
const PLACES = 4

/** The ports of http and https; a URL leaves its own scheme's out. */
const webPort = (port: string) => port === '' || port === '80' || port === '443'

/** What reaches the outside; tests say what may be reached on this machine. */
export function outsidePictures(
  opts: { allow?: Allow; allowPort?: (port: string) => boolean; timeoutMs?: number } = {},
): OutsidePictures {
  const inPlace = atMost(PLACES)
  return (url, signal) =>
    inPlace(signal, async () => {
      const got = await fetchOutside(
        url,
        { ...IMAGE, maxBytes: PICTURE_MAX_BYTES },
        {
          timeoutMs: opts.timeoutMs ?? BUDGET_MS,
          allowPort: opts.allowPort ?? webPort,
          signal,
          ...(opts.allow ? { allow: opts.allow } : {}),
        },
      )
      return got && !signal.aborted ? pictureFrom(got.body) : null
    })
}

/**
 * Runs at most `places` pieces of work at a time, the rest in the order they came. One given up
 * before its turn is null and takes no place.
 */
function atMost(places: number) {
  let free = places
  const waiting = new Set<() => void>()

  const turn = (signal: AbortSignal) =>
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
        waiting.delete(start)
        resolve(false)
      }
      waiting.add(start)
      signal.addEventListener('abort', giveUp, { once: true })
    })

  return async <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | null> => {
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
