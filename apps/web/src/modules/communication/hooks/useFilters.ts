import { partyKey } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAccountToday } from '../../../shell/auth'
import { useEveryProject } from '../../../shell/projects'
import { partiesQuery } from '../api'
import {
  filtersOf,
  filtersQuery,
  withFilter,
  type FilterPatch,
  type Filters,
} from '../logic/filters'

/**
 * The threads' filters, kept in the address: the overview and the sidebar read the same ones, and
 * a refresh keeps them. `names` says what their ids are called.
 */
export function useFilters() {
  const [search, setSearch] = useSearchParams()
  const today = useAccountToday()
  const filters = filtersOf(search)
  const parties = useQuery({ ...partiesQuery(''), enabled: filters.with !== undefined })
  const projects = useEveryProject()
  const named = parties.data?.find((p) => partyKey(p.party) === filters.with)?.party
  const names = {
    with: named ? (named.type === 'address' ? named.address : named.name) : null,
    project: projects.data?.find((p) => p.id === filters.project)?.name ?? null,
  }
  const set = (next: Filters) => setSearch((was) => withFilter(was, next), { replace: true })
  return {
    filters,
    names,
    query: filtersQuery(filters, today),
    set,
    change: (patch: FilterPatch) => {
      const next = { ...filters, ...patch } as Record<string, unknown>
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
      if (!next.with) delete next.as
      set(next as Filters)
    },
    clear: () => set({}),
  }
}
