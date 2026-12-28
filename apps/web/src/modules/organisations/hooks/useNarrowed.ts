import { useSearchParams } from 'react-router-dom'
import { narrowingOf } from '../logic/overviewHref'

/** The overview's narrowing that this page's address carries, to go on to its next address. */
export function useNarrowed(): string {
  const [params] = useSearchParams()
  return narrowingOf(params)
}
