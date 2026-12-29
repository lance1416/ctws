import { partyKey } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAccountToday } from '../../../shell/auth'
import { useAddress, useListText } from '../../../shell/lists'
import { useEveryProject } from '../../../shell/projects'
import { partiesQuery } from '../api'
import {
  filtersOf,
  filtersQuery,
  givenSort,
  isFiltered,
  pickedSort,
  withFilter,
  type FilterPatch,
  type Filters,
  type ThreadSort,
} from '../logic/filters'

/**
 * The threads' search, filters and order, kept in the address: the overview and the sidebar read
 * the same ones, and a refresh keeps them. `names` says what their ids are called.
 */
export function useFilters() {
  const [search, setSearch] = useSearchParams()
  const [, changeAddress] = useAddress()
  const today = useAccountToday()
  const text = useListText()
  const filters = filtersOf(search)
  const picked = pickedSort(search)
  const parties = useQuery({ ...partiesQuery(''), enabled: filters.with !== undefined })
  const projects = useEveryProject()
  const named = parties.data?.find((p) => partyKey(p.party) === filters.with)?.party
  const names = {
    with: named ? (named.type === 'address' ? named.address : named.name) : null,
    project: projects.data?.find((p) => p.id === filters.project)?.name ?? null,
  }
  const put = (next: Filters, without: readonly string[] = []) =>
    setSearch(
      (was) => {
        const to = withFilter(was, next)
        for (const key of without) to.delete(key)
        return to
      },
      { replace: true },
    )
  return {
    filters,
    names,
    text,
    /** Whether a search or a filter is on. */
    narrowed: isFiltered(filters) || text.text !== '',
    sort: picked ?? givenSort(filters),
    query: {
      ...filtersQuery(filters, today),
      ...(text.text ? { q: text.text } : {}),
      ...(picked ? { sort: picked } : {}),
    },
    set: (next: Filters) => put(next),
    change: (patch: FilterPatch) => {
      const next = { ...filters, ...patch } as Record<string, unknown>
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
      if (!next.with) delete next.as
      put(next as Filters)
    },
    sortBy: (sort: ThreadSort) =>
      changeAddress({ sort: sort === givenSort(filters) ? null : sort }),
    /** The search and the filters off; the order stays. */
    clear: () => put({}, ['q']),
  }
}
