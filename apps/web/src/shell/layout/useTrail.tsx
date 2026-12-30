import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { useRegistry } from '../registry'
import { MORE_PATH } from './BottomBar'
import { type Crumbs, usePage } from './page'
import { PLACES } from './places'
import { arrived, cameFrom, onTrail, setTrail, type Tab, trailNow } from './trail'

/** This place in the browser's history. The first page of a visit has no key of its own. */
function useVisitId(): string {
  const { key, pathname } = useLocation()
  return key === 'default' ? `default:${pathname}` : key
}

const useTrailNow = () => useSyncExternalStore(onTrail, trailNow)

/** Records each page as it is come to, and what it is called. */
export function TrailKeeper() {
  const { pathname, search } = useLocation()
  const how = useNavigationType()
  const id = useVisitId()
  const at = useRef<string | null>(null)
  const kinds = useRegistry().kinds
  const page = usePage('useCrumbs')
  useLayoutEffect(() => {
    // The router's own count of its places.
    const { idx = 0 } = (window.history.state ?? {}) as { idx?: number }
    const areas = [MORE_PATH, ...PLACES.map((p) => p.to), ...kinds.map((k) => k.to)]
    setTrail(arrived(trailNow(), at.current, { id, idx, pathname, search, how }, areas))
    at.current = id
  }, [id, pathname, search, how, kinds])
  return page && <Named key={page.id} id={id} useCrumbs={page.value} />
}

function Named({ id, useCrumbs }: { id: string; useCrumbs: () => Crumbs }) {
  const label = useCrumbs().at(-1)?.label ?? null
  const known = useTrailNow()[id]
  useLayoutEffect(() => {
    if (known && known.label !== label) setTrail({ ...trailNow(), [id]: { ...known, label } })
  }, [known, id, label])
  return null
}

/** The page this one was opened from, by name; null when it was opened from outside the app. */
export function useCameFrom(): { to: string; label: string; steps: number } | null {
  const from = cameFrom(useTrailNow(), useVisitId())
  if (!from?.visit.label) return null
  return { to: from.visit.to, label: from.visit.label, steps: from.steps }
}

/** The phone's tab that is lit, if any. */
export function useTab(): Tab | null {
  return useTrailNow()[useVisitId()]?.tab ?? null
}
