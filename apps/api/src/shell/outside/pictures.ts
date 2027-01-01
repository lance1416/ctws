import { atMost } from '@ctws/core'
import { pictureFrom } from '../../platform/images'
import { type Allow, fetchOutside, IMAGE } from '../../platform/outbound/fetch'

/**
 * The picture at an address, made anew as WebP; null for every way of failing. It is fetched
 * because a person pressed for it, and the address is someone else's: nothing is kept, and who
 * asks can give up with `signal`.
 */
export type OutsidePictures = (url: string, asker: Asker) => Promise<Buffer | null>
type Asker = { person: string; signal: AbortSignal }

/** More than a card's picture may have: these are photos, and someone is waiting to see them. */
export const PICTURE_MAX_BYTES = 5 * 1024 * 1024
const BUDGET_MS = 5000
/** At one time, for the whole server: each may hold a large picture in memory. */
const PLACES = 4
/** Of those, for one person: a text full of slow addresses leaves the others theirs. */
const PLACES_EACH = 2

/** The ports of http and https; a URL leaves its own scheme's out. */
const webPort = (port: string) => port === '' || port === '80' || port === '443'

/** What reaches the outside; tests say what may be reached on this machine. */
export function outsidePictures(
  opts: { allow?: Allow; allowPort?: (port: string) => boolean; timeoutMs?: number } = {},
): OutsidePictures {
  const inPlace = atMost(PLACES)
  const inOwnPlace = atMostEach(PLACES_EACH)
  const fetched = (url: string, signal: AbortSignal) =>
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
      return got && !signal.aborted ? pictureFrom(got.body, signal) : null
    })
  return (url, { person, signal }) => inOwnPlace(person, signal, () => fetched(url, signal))
}

/** `atMost` for each person apart, forgotten once nothing of theirs is left. */
function atMostEach(places: number) {
  const people = new Map<string, { run: ReturnType<typeof atMost>; asked: number }>()
  return async <T>(person: string, signal: AbortSignal, work: () => Promise<T>) => {
    const own = people.get(person) ?? { run: atMost(places), asked: 0 }
    people.set(person, own)
    own.asked++
    try {
      return await own.run(signal, work)
    } finally {
      if (--own.asked === 0) people.delete(person)
    }
  }
}
