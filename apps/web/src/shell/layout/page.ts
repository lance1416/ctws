import type { QueryClient } from '@tanstack/react-query'
import type { IconComponent } from '../../platform/ui/icons'
import { useMatches, type Params } from 'react-router-dom'
import type { Registry } from '../registry'
import { useSubject } from './subject'

/** Where a step of a page's path links. */
type Step = { label: string; to: string }

/**
 * A page's canonical path: steps that link, then the page itself, which does not. A page outside
 * the icon bar's places may bring its own icon, as a place's crumb has one.
 */
export type Crumbs = readonly [] | readonly [...Step[], { label: string; icon?: IconComponent }]

/**
 * What a route tells the frame about its page, as its `handle`. The frame reads it from the
 * matched routes, so it holds from the page's first render rather than an effect later.
 */
export type PageHandle = {
  /**
   * The page's place in the hierarchy, not the way it was reached. A hook, so a page whose name is
   * data can read it; the frame calls it once per page.
   */
  useCrumbs?: () => Crumbs
  /**
   * What the page is, before its place in the browser's title, where its path has no word for it: a
   * form ("New person"), a section of the settings.
   */
  title?: string | ((params: Params) => string | null)
  /**
   * What the page will ask for, started as soon as the session is known, before anything is drawn:
   * the same queries its parts make, so they find them in flight. The router
   * gives each page that has one a loader (app/router.tsx).
   */
  prefetch?: (at: PrefetchAt) => void
}

/** What a page's `prefetch` is given: the cache, the address's params, and the account's today. */
export type PrefetchAt = {
  qc: QueryClient
  params: Params
  /** `YYYY-MM-DD` in the account's zone, as `useAccountToday` says it. */
  today: string
  registry: Registry
}

/** The deepest matched route's say on `key`, and that route's id. */
export function usePage<K extends keyof PageHandle>(
  key: K,
): { id: string; value: NonNullable<PageHandle[K]> } | null {
  const matches = useMatches()
  for (const match of [...matches].reverse()) {
    const value = (match.handle as PageHandle | undefined)?.[key]
    if (value !== undefined) return { id: match.id, value: value as NonNullable<PageHandle[K]> }
  }
  return null
}

/** A page at the top of the hierarchy, named `label`: a module's root or a page across kinds. */
export const topPage = (label: string, icon?: IconComponent): PageHandle => ({
  useCrumbs: () => [icon ? { label, icon } : { label }],
})

/**
 * A thing's own page under its kind: "People", then "Mira Chen". The name is the one the
 * page says it is about (`useSubjectOf`), so it reads the same as the page's head, and a page
 * still loading is its kind alone.
 */
export const thingPage = (label: string, to: string): PageHandle => ({
  useCrumbs: () => {
    const subject = useSubject()
    return subject ? [{ label, to }, { label: subject.title }] : [{ label }]
  },
})
