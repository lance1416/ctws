import { useLayoutEffect } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { setPageTitle } from '../../platform/ui/pageTitle'
import { usePage, type Crumbs } from './page'
import { useSpace } from '../teams/useSpace'
import { placeOf } from './places'

/**
 * The browser's title, from what the page says of itself: "Mira Chen, People, CTWS". What the page
 * is comes first, as a tab shows little more; a screen reader says it as the page changes.
 * In a team its name is said after the page's: two tabs can be of two workspaces.
 */
export function PageTitle() {
  const page = usePage('useCrumbs')
  // Keyed by the route, so the page's hook is always the same one while it is mounted.
  return page && <Said key={page.id} useCrumbs={page.value} />
}

function Said({ useCrumbs }: { useCrumbs: () => Crumbs }) {
  const crumbs = useCrumbs()
  const own = usePage('title')?.value
  const params = useParams()
  const place = placeOf(useLocation().pathname)
  const words = [
    ...(place ? [place.label] : []),
    ...crumbs.map((c) => c.label),
    typeof own === 'function' ? own(params) : own,
  ].filter((w): w is string => !!w)
  const team = useSpace()?.team?.name
  const title = [...[...new Set(words)].reverse(), ...(team ? [team] : [])].join(', ')
  useLayoutEffect(() => setPageTitle(title), [title])
  return null
}
