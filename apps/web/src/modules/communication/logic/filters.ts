import {
  CHANNELS,
  DIRECTIONS,
  PARTY_ROLES,
  type Channel,
  type Direction,
  type PartyRole,
  type ThreadListQuery,
} from '@ctws/contracts'
import { addDays } from '@ctws/core/day'

/** The Date filter's choices, as days back from today, today included. */
export const DATE_DAYS = [7, 30, 90, 365] as const
type DateDays = (typeof DATE_DAYS)[number]

/**
 * What the threads are filtered by, as the address keeps it. `with` is a party as the server
 * names one (`person:<id>`); `as` narrows it to one role.
 */
export type Filters = {
  with?: string
  as?: PartyRole
  channel?: Channel
  direction?: Direction
  project?: string
  date?: DateDays
  awaiting?: true
}

/** A change to some filters: one set to undefined is turned off. */
export type FilterPatch = { [K in keyof Filters]?: Filters[K] | undefined }

export type FilterName = 'with' | 'channel' | 'direction' | 'project' | 'date' | 'awaiting'

/** In the bar's order. */
export const FILTER_NAMES: readonly FilterName[] = [
  'awaiting',
  'with',
  'channel',
  'direction',
  'project',
  'date',
]

/** Those with a value to choose; Awaiting reply is on or off. */
export type ValueFilterName = Exclude<FilterName, 'awaiting'>
export const VALUE_FILTERS = FILTER_NAMES.filter((n): n is ValueFilterName => n !== 'awaiting')

/** The orders the threads can be in. */
export const THREAD_SORTS = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'followup', label: 'Follow-up day' },
] as const
export type ThreadSort = (typeof THREAD_SORTS)[number]['id']

/** The order picked, as the address keeps it; null when none is. */
export const pickedSort = (search: URLSearchParams): ThreadSort | null =>
  THREAD_SORTS.find((s) => s.id === search.get('sort'))?.id ?? null

/** The order the filters give: what waits by the day to follow up, the rest newest first. */
export const givenSort = (f: Filters): ThreadSort => (f.awaiting ? 'followup' : 'newest')

const PARAMS = ['with', 'as', 'channel', 'direction', 'project', 'date', 'awaiting'] as const

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | undefined =>
  list.find((v) => v === value)

/** The filters an address asks for; whatever is not one of them is left out. */
export function filtersOf(search: URLSearchParams): Filters {
  const f: Filters = {}
  const party = search.get('with')
  if (party && /^(person|organisation|address):./.test(party)) {
    f.with = party
    const as = oneOf(PARTY_ROLES, search.get('as'))
    if (as) f.as = as
  }
  const channel = oneOf(CHANNELS, search.get('channel'))
  if (channel) f.channel = channel
  const direction = oneOf(DIRECTIONS, search.get('direction'))
  if (direction) f.direction = direction
  const project = search.get('project')
  if (project) f.project = project
  const date = DATE_DAYS.find((d) => String(d) === search.get('date'))
  if (date) f.date = date
  if (search.get('awaiting') === '1') f.awaiting = true
  return f
}

/** The address's search with these filters in place of whatever filters it had. */
export function withFilter(search: URLSearchParams, f: Filters): URLSearchParams {
  const next = new URLSearchParams(search)
  for (const p of PARAMS) next.delete(p)
  for (const p of PARAMS) {
    const value = f[p]
    if (value === undefined) continue
    next.set(p, value === true ? '1' : String(value))
  }
  return next
}

/** Whether any filter is on. */
export const isFiltered = (f: Filters): boolean =>
  FILTER_NAMES.some((name) => f[name] !== undefined)

/** The server's query for these filters, the days counted back from `today`. */
export function filtersQuery(f: Filters, today: string): ThreadListQuery {
  return {
    ...(f.with ? { with: f.with, ...(f.as ? { as: f.as } : {}) } : {}),
    ...(f.channel ? { channel: f.channel } : {}),
    ...(f.direction ? { direction: f.direction } : {}),
    ...(f.project ? { projectId: f.project as ThreadListQuery['projectId'] } : {}),
    ...(f.date ? { from: addDays(today, 1 - f.date), to: today } : {}),
    ...(f.awaiting ? { awaiting: 'true' as const } : {}),
  }
}

export const CHANNEL_NAME: Record<Channel, string> = {
  email: 'Email',
  call: 'Call',
  message: 'Message',
  in_person: 'In person',
  other: 'Other',
}

export const ROLE_NAME: Record<PartyRole, string> = { from: 'From', to: 'To', cc: 'Cc', bcc: 'Bcc' }

export const dateWords = (days: DateDays) => (days === 365 ? 'Last 12 months' : `Last ${days} days`)

/** What the filters' ids are called: the party's and the project's names. */
type Names = { with?: string | null; project?: string | null }

/** A filter's chip: its name, and its value when it is on. */
export function filterChip(
  name: FilterName,
  f: Filters,
  names: Names,
): { name: string; value: string | null } {
  switch (name) {
    case 'with':
      return {
        name: 'With',
        value: f.with ? `${names.with ?? 'Someone'}${f.as ? ` as ${ROLE_NAME[f.as]}` : ''}` : null,
      }
    case 'channel':
      return { name: 'Channel', value: f.channel ? CHANNEL_NAME[f.channel] : null }
    case 'direction':
      return {
        name: 'Direction',
        value: f.direction ? (f.direction === 'sent' ? 'Sent' : 'Received') : null,
      }
    case 'project':
      return { name: 'Project', value: f.project ? (names.project ?? 'A project') : null }
    case 'date':
      return { name: 'Date', value: f.date ? dateWords(f.date) : null }
    case 'awaiting':
      return { name: 'Awaiting reply', value: f.awaiting ? 'Awaiting reply' : null }
  }
}

const BY: Record<Channel, string> = {
  email: 'by email',
  call: 'by call',
  message: 'by message',
  in_person: 'in person',
  other: 'by other means',
}

const WITH_AS: Record<PartyRole, (name: string) => string> = {
  from: (n) => `from ${n}`,
  to: (n) => `to ${n}`,
  cc: (n) => `with ${n} in Cc`,
  bcc: (n) => `with ${n} in Bcc`,
}

/** The filters as a sentence, for when they leave nothing: "No threads with Lena, by call." */
export function noneSentence(f: Filters, names: Names): string {
  const who = names.with ?? 'them'
  const parts = [
    f.with ? (f.as ? WITH_AS[f.as](who) : `with ${who}`) : null,
    f.channel ? BY[f.channel] : null,
    f.direction ? f.direction : null,
    f.project ? `in ${names.project ?? 'the project'}` : null,
    f.date ? (f.date === 365 ? 'in the last 12 months' : `in the last ${f.date} days`) : null,
    f.awaiting ? 'awaiting a reply' : null,
  ].filter((p) => p !== null)
  return `No threads ${parts.join(', ')}.`
}
