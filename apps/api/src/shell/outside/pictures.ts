import { atMost } from '@ctws/core'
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
