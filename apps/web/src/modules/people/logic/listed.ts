import type { PeopleRowsQuery } from '@ctws/contracts'
import { circleId, idFrom } from '@ctws/contracts'

/** The orders the people can be in. */
export const PEOPLE_SORTS = [
  { id: 'name', label: 'Name' },
  { id: 'touch', label: 'Last in touch' },
  { id: 'birthday', label: 'Birthday' },
  { id: 'added', label: 'Added' },
] as const
export type PeopleSort = (typeof PEOPLE_SORTS)[number]['id']

/** What the list of people is narrowed to and ordered by, as the address keeps it. */
export type Listed = {
  touch: 'recent' | 'quiet' | null
  soon: boolean
  circle: string | null
  /** As picked; null is the order the filters give it. */
  picked: PeopleSort | null
}

const TOUCH = ['recent', 'quiet'] as const

export function listedOf(params: URLSearchParams): Listed {
  return {
    touch: TOUCH.find((t) => t === params.get('touch')) ?? null,
    soon: params.get('birthday') === 'soon',
    circle: params.get('circle'),
    picked: PEOPLE_SORTS.find((s) => s.id === params.get('sort'))?.id ?? null,
  }
}

/** The order in force: the one picked, else the one the server gives the filters. */
export const sortOf = (l: Listed): PeopleSort =>
  l.picked ?? (l.touch ? 'touch' : l.soon ? 'birthday' : 'name')

export const isFiltered = (l: Listed) => l.touch !== null || l.soon || l.circle !== null

export const rowsQuery = (l: Listed, text: string): Omit<PeopleRowsQuery, 'view'> => ({
  ...(text ? { q: text } : {}),
  ...(l.touch ? { touch: l.touch } : {}),
  ...(l.soon ? { birthday: 'soon' as const } : {}),
  ...(l.circle ? { circle: idFrom(circleId, l.circle) } : {}),
  ...(l.picked ? { sort: l.picked } : {}),
})
