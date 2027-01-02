import { spaceKey } from '../../platform/http/space'
import { INSPECT } from './inspectorAddress'
import { KIND_TAB } from './places'

/**
 * The pages this browser tab came by, one record for each place in its history, so that a phone's
 * way back can name the page it goes to. Kept for the tab, so a reload does not lose it.
 */
export type Tab = 'today' | 'calendar' | typeof KIND_TAB | 'more'

/** The tabs that are pages themselves, as their addresses begin; More is for all the others. */
export const PAGE_TABS: readonly Exclude<Tab, 'more'>[] = ['today', 'calendar', KIND_TAB]

export type Visit = {
  /** Its place in the browser's history. */
  idx: number
  /** The visit it was opened from. */
  from: string | null
  pathname: string
  /** With its search, for a link that opens it. */
  to: string
  /** What the page is called, once it has said so. */
  label: string | null
  /** The phone's tab it is under: the one it was opened from. None for the page the app starts on. */
  tab: Tab | null
}

export type Trail = Readonly<Record<string, Visit>>

/** Each workspace has its own: the names of its pages are kept too. */
const KEY = spaceKey('ctws:trail')

/** More than anyone goes back; past it the oldest go. */
const MOST = 200

/** The tab a page is always under; null for a page that stays under the one it was opened from. */
function ownTab(
  pathname: string,
  areas: readonly string[],
  tabs: readonly Exclude<Tab, 'more'>[],
): Tab | null {
  return tabs.find((t) => pathname === `/${t}`) ?? (areas.includes(pathname) ? 'more' : null)
}

/** Opened from nothing: under its own area's. */
const areaTab = (pathname: string, tabs: readonly Exclude<Tab, 'more'>[]): Tab =>
  tabs.find((t) => pathname.split('/')[1] === t) ?? 'more'

export type Arrival = {
  id: string
  idx: number
  pathname: string
  search: string
  how: 'PUSH' | 'REPLACE' | 'POP'
}

/** The trail with where the browser is now in it. `at` is where it was, null as the app starts. */
export function arrived(
  trail: Trail,
  at: string | null,
  { id, idx, pathname, search, how }: Arrival,
  areas: readonly string[],
  tabs = PAGE_TABS,
): Trail {
  const known = trail[id]
  const was = at === null ? undefined : trail[at]
  // Gone back to, or drawn again after a reload: it came from where it came from.
  const from =
    known?.from ??
    (how === 'PUSH' && at !== id ? at : how === 'REPLACE' ? (was?.from ?? null) : null)
  const before = from === null ? undefined : trail[from]
  // A filter changes the address in place; the page is the same one.
  const same = known ?? (how === 'REPLACE' && was?.pathname === pathname ? was : undefined)
  const visit: Visit = {
    idx,
    from,
    pathname,
    to: pathname + search,
    label: same?.label ?? null,
    tab:
      pathname === '/'
        ? null
        : (ownTab(pathname, areas, tabs) ?? same?.tab ?? before?.tab ?? areaTab(pathname, tabs)),
  }
  const kept = Object.entries(trail).filter(([key]) => key !== id)
  return Object.fromEntries([...kept.slice(1 - MOST), [id, visit]])
}

/** A form has Cancel, and is not a page to go back to: it was left as it was saved. */
export const isForm = (pathname: string) => /\/new$/.test(pathname)

/** A page with this very thing open beside it, or over it on a phone. */
const shows = (visit: Visit, pathname: string) =>
  new URLSearchParams(visit.to.slice(visit.pathname.length))
    .get(INSPECT)
    ?.split(':')[1]
    ?.split('@')[0] === pathname.split('/').at(-1)

/**
 * The last page before this one that is another page, and how many steps back it is. One that shows
 * this thing in its inspector is gone over too: Back from the full page leaves the thing.
 */
export function cameFrom(trail: Trail, id: string): { visit: Visit; steps: number } | null {
  const here = trail[id]
  if (!here) return null
  const seen = new Set([id])
  let next = here.from
  while (next !== null && !seen.has(next)) {
    seen.add(next)
    const visit = trail[next]
    if (!visit) return null
    if (visit.pathname !== here.pathname && !isForm(visit.pathname) && !shows(visit, here.pathname))
      return visit.idx < here.idx ? { visit, steps: here.idx - visit.idx } : null
    next = visit.from
  }
  return null
}

let trail: Trail | null = null
const listeners = new Set<() => void>()

/** Read once; what is not readable (site data blocked) is a trail that starts here. */
export function trailNow(): Trail {
  if (trail) return trail
  try {
    trail = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Trail
  } catch {
    trail = {}
  }
  return trail
}

export function setTrail(next: Trail): void {
  if (next === trail) return
  trail = next
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Not kept across a reload; this visit still has it.
  }
  for (const changed of listeners) changed()
}

export function onTrail(changed: () => void): () => void {
  listeners.add(changed)
  return () => listeners.delete(changed)
}
