import { matchQuery, QueryCache, QueryClient } from '@tanstack/react-query'
import type { MeResponse } from '@ctws/contracts'
import { hasAccessEnded, onAccessBack } from '../platform/http/access'
import { isSignedOut } from '../platform/http/api'
import { readAgainEvery } from '../platform/http/everySoOften'
import { isClosed } from '../platform/http/outOfTeam'
import { refreshAfterWrites } from '../platform/http/refresh'
import { retryOnce } from '../platform/http/retry'
import { readAgainOnReturn } from '../platform/http/returned'
import { inPlace, watchHands } from '../platform/ui/undisturbed'
import { meKey } from '../shell/auth'
import { registry } from './registry'

/**
 * The reads the page on screen had its loader start, by query, with how many answers the query had
 * then: its next answer is the one the page's parts, mounting now, would ask for. A navigation
 * fills `asking` as its loader runs and hands it over when it lands (`landed`); one with no loader
 * hands over nothing, so nothing from an earlier page is taken as new.
 */
let asking = new Map<string, number>()
let askedByLoader = new Map<string, number>()

/** Runs a loader's prefetches, noting each read they start; gives back what they give. */
export function asLoader<T>(prefetch: () => T): T {
  const stop = queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'fetch')
      asking.set(event.query.queryHash, event.query.state.dataUpdateCount)
  })
  try {
    return prefetch()
  } finally {
    stop()
  }
}

/** A navigation has landed: its loader's reads are the page's now, and only those. */
export function landed(): void {
  askedByLoader = asking
  asking = new Map()
}

/** The one query cache: the providers hand it to the pages, the router's loaders fill it early. */
export const queryClient: QueryClient = new QueryClient({
  // At most one retry: the default three hide a down server behind a spinner for seconds.
  // A page's loader asks for its data before the page is drawn; the parts that mount a moment later
  // take that answer rather than ask again. Anything else read before is asked for again on
  // mounting, as is an answer a write has marked stale since.
  defaultOptions: {
    queries: {
      retry: retryOnce,
      refetchOnMount: (query) => {
        const before = askedByLoader.get(query.queryHash)
        return (
          before === undefined ||
          query.state.isInvalidated ||
          query.state.dataUpdateCount !== before + 1
        )
      },
    },
    // A write is sent when it is made, never held for the connection to come back: offline, it
    // fails at once and says so, and nothing is sent later behind the page's back.
    mutations: { networkMode: 'always' },
  },
  // A later read that failed leaves on the page what was there: signed out, that is not the page's
  // to keep, so whose it is is asked again.
  queryCache: new QueryCache({
    onError: (error) => {
      if (isSignedOut(error)) void queryClient.invalidateQueries({ queryKey: meKey })
    },
  }),
  mutationCache: refreshAfterWrites(() => queryClient, registry.staleFor, meKey),
})
readAgainOnReturn(queryClient)
// What could not be read while something in front of the server asked for a sign-in.
onAccessBack(() => void queryClient.invalidateQueries())

/** How soon a change that another member made shows. */
const SHOWN_WITHIN_MS = 20_000

/**
 * Somebody else can change what this page shows: the account is in a team. Its private pages are
 * read again too, as they show what it has to do in its teams.
 */
const isInATeam = () =>
  !isClosed() && (queryClient.getQueryData<MeResponse | null>(meKey)?.teams?.length ?? 0) > 0

function keepUp(): () => void {
  const hands = watchHands()
  const stop = readAgainEvery(
    queryClient,
    SHOWN_WITHIN_MS,
    () => isInATeam() && !hasAccessEnded(),
    {
      // Who is signed in is asked at addresses that the edge lets through only so many times a minute.
      never: meKey,
      isBusy: hands.areBusy,
      writtenIn: hands.writtenIn,
      put: inPlace,
    },
  )
  return () => {
    stop()
    hands.stop()
  }
}

/**
 * Keeps what the page shows up to date with the other members, until what is returned is called.
 * Nothing runs for an account that is in no team.
 */
export function keepUpWithTeams(): () => void {
  let stop: (() => void) | null = null
  const check = () => {
    if (isInATeam()) stop ??= keepUp()
    else {
      stop?.()
      stop = null
    }
  }
  const unwatch = queryClient.getQueryCache().subscribe(({ query }) => {
    if (matchQuery({ queryKey: meKey }, query)) check()
  })
  check()
  return () => {
    unwatch()
    stop?.()
  }
}
