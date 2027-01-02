import { ACCESS_REQUIRED } from '@ctws/contracts'
import { useSyncExternalStore } from 'react'

/**
 * What may stand in front of the server, Cloudflare Access for one, has a session of its own. When
 * that ends, it answers in the place of CTWS, and the page is told apart from one that is signed
 * out of CTWS, and from one that is offline.
 */

/** Who ended it, as far as the page can know. */
type Front = 'cloudflare' | 'other'

/** With this mark Access answers a request with 401, where it would send a page to its sign-in. */
const MARK = { 'x-requested-with': 'XMLHttpRequest' }

/** Every request goes with these: one sent on to a sign-in on another host could never be read. */
export const AS_ITSELF = { headers: MARK, redirect: 'manual' } as const

/** Cloudflare's own number for a request, on what it passes on and on what it answers itself. */
const CLOUDFLARES = 'cf-ray'
let isBehindCloudflare = false

/** How soon it is looked at again whether the person has signed in, while the page is in sight. */
const LOOKS_MS = 5_000
/** The longest a look waits for its answer. */
const LOOK_MS = 5_000

let ended: Front | null = null
/** Counts each end and each return, so that an answer is known to be from before the last of them. */
let turn = 0
const watchers = new Set<() => void>()
const backs = new Set<() => void>()

const subscribe = (watcher: () => void) => {
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

const WORDS: Record<Front, string> = {
  cloudflare: 'Cloudflare Access ended your session.',
  other: 'The sign-in page in front of CTWS ended your session.',
}
const SAVES_NOTHING = 'Nothing can be saved until you sign in again.'

/** Why nothing can be saved, as the page says it; null while the server can be asked. */
export const accessEndedWhy = (): string | null => ended && `${WORDS[ended]} ${SAVES_NOTHING}`
export const useAccessEndedWhy = () =>
  useSyncExternalStore(subscribe, accessEndedWhy, accessEndedWhy)

export const hasAccessEnded = () => ended !== null
/** True from the first request that was stopped in front of the server to its next answer. */
export const useAccessEnded = () => useSyncExternalStore(subscribe, hasAccessEnded, hasAccessEnded)

/** Stopped in front of the server, which was not asked and so did nothing. */
export class AccessEndedError extends Error {
  constructor() {
    super(accessEndedWhy() ?? 'Sign in again.')
    this.name = 'AccessEndedError'
  }
}

/** Has `run` called each time that the server answers again. Until what is returned is called. */
export function onAccessBack(run: () => void): () => void {
  backs.add(run)
  return () => void backs.delete(run)
}

/** To be taken as a request is sent, and given to `frontAnswered` and `serverAnswered`. */
export const turnNow = () => turn
/** Another number after each end and each return: what had failed to load may load now. */
export const useAccessTurn = () => useSyncExternalStore(subscribe, turnNow, turnNow)

/** The answer has come: whether it went through Cloudflare. */
function note(res: Response): void {
  if (res.headers.has(CLOUDFLARES)) isBehindCloudflare = true
}

/**
 * Whether this is the answer of what stands in front: a way to another page, which CTWS never
 * gives, a 401 that CTWS did not write, or the server's own word that Access did not let it
 * through. `type` is that of the problem, where the answer is one.
 */
export function isFronts(res: Response, type: string | undefined): boolean {
  if (res.type === 'opaqueredirect') return true
  if (res.status === 403) return type === ACCESS_REQUIRED
  return res.status === 401 && !type?.startsWith('urn:ctws:problem:')
}

/** An answer of what stands in front, to a request sent in the turn `sent`. */
export function frontAnswered(res: Response, type: string | undefined, sent: number): void {
  note(res)
  // From before the person signed in again, it says nothing of now.
  if (ended || sent !== turn) return
  ended = isBehindCloudflare || type === ACCESS_REQUIRED ? 'cloudflare' : 'other'
  turn++
  for (const event of LOOK_AT) window.addEventListener(event, look)
  document.addEventListener('visibilitychange', look)
  wait()
  tell()
}

/** An answer of the server to a request sent in the turn `sent`. */
export function serverAnswered(res: Response, sent: number): void {
  note(res)
  // One that fails may be that of a proxy, for a server that is not there.
  if (!ended || sent !== turn || res.status >= 500) return
  ended = null
  turn++
  clearTimeout(timer)
  for (const type of LOOK_AT) window.removeEventListener(type, look)
  document.removeEventListener('visibilitychange', look)
  tell()
  for (const back of backs) back()
}

function tell(): void {
  for (const watcher of watchers) watcher()
}

/** The person is back from where they signed in, or from a night. */
const LOOK_AT = ['focus', 'pageshow', 'online']
let timer: ReturnType<typeof setTimeout> | undefined
let isLooking = false

const wait = () => {
  clearTimeout(timer)
  timer = setTimeout(look, LOOKS_MS)
}

/** Asks whether the server answers again. Not from a tab out of sight: coming back to it asks. */
function look(): void {
  if (document.visibilityState === 'hidden' || navigator.onLine === false) return
  if (isLooking) return
  isLooking = true
  void pageAnswers('/').finally(() => {
    isLooking = false
    if (ended) wait()
  })
}

/**
 * Whether the page at `address` can be read: it is the server's own, needs nobody to be signed in
 * to CTWS, and is let through as everything else is.
 */
export async function pageAnswers(address: string, signal?: AbortSignal): Promise<boolean> {
  const sent = turn
  const limit = AbortSignal.timeout(LOOK_MS)
  try {
    const res = await fetch(address, {
      ...AS_ITSELF,
      method: 'HEAD',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    })
    // It has no body to say more: nothing of the server refuses its page with 403 but this.
    const type = res.status === 403 ? ACCESS_REQUIRED : undefined
    if (isFronts(res, type)) frontAnswered(res, type, sent)
    else if (res.ok) serverAnswered(res, sent)
    return res.ok
  } catch {
    return false
  }
}

/**
 * Asked when something did not arrive and the browser does not say why: a part of the page, or a
 * file that was being sent. Only Cloudflare is known to do so, so behind nothing it asks nothing.
 */
export async function findAccessEnded(): Promise<boolean> {
  if (!ended && isBehindCloudflare && navigator.onLine !== false) await pageAnswers('/')
  return hasAccessEnded()
}

/** Whether `findAccessEnded` has something to ask. */
export const mayFindAccessEnded = () =>
  !ended && isBehindCloudflare && typeof navigator !== 'undefined' && navigator.onLine !== false
