import {
  api,
  type DeletedResponse,
  idFrom,
  type BirthdayPreviewResponse,
  type CircleId,
  type CreatePersonBody,
  type OrganisationId,
  type PeopleRowsQuery,
  type PersonResponse,
  type PersonChannel,
  type PersonRoleInput,
  type RoleId,
  type PutCirclesBody,
  type RemindLead,
  type TouchEvery,
  type getInTouchResponse,
  type UpdatePersonBody,
  personId,
  type PersonId,
} from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import type { z } from 'zod'
import type { MakeOnce } from '../../platform/forms/saves'
import { call, type CallOptions, everyPage } from '../../platform/http/api'
import type { ListChange } from '../../platform/forms/listChange'
import { listPages } from '../../shell/lists'

/** A birthday as the form holds it, before the server works out what it means. */
export type BirthdayDraft = {
  calendar: 'solar' | 'lunar'
  year: number | null
  month: number
  day: number
  leapMonth: boolean
  hourBranch: number | null
  remindLead: RemindLead
}

async function listPeople(signal: AbortSignal): Promise<PersonResponse[]> {
  const pages = await everyPage(
    (cursor) => call(api.people.list, { query: { cursor } }, { signal }),
    signal,
  )
  return pages.flatMap((p) => p.people)
}

/** What a birthday being typed would mean; the server answers, so the lunar rules live once. */
function previewBirthday(
  draft: BirthdayDraft,
  signal: AbortSignal,
): Promise<BirthdayPreviewResponse> {
  return call(
    api.people.birthdayPreview,
    {
      query: {
        calendar: draft.calendar,
        month: draft.month,
        day: draft.day,
        ...(draft.year !== null ? { year: draft.year } : {}),
        ...(draft.leapMonth ? { leap: 'true' } : {}),
        ...(draft.hourBranch !== null ? { hour: draft.hourBranch } : {}),
      },
    },
    { signal },
  )
}

/** This module's query keys. Every one starts with `'people'`, so `all` reaches each of them. */
export const peopleKeys = {
  all: ['people'] as const,
  list: ['people', 'list'] as const,
  birthdays: ['people', 'birthdays'] as const,
  touch: ['people', 'touch'] as const,
  rows: ['people', 'rows'] as const,
  circles: ['people', 'circles'] as const,
  calendar: (range: { from: string; to: string }) =>
    ['people', 'calendar', range.from, range.to] as const,
  birthdayPreview: (draft: BirthdayDraft) =>
    [
      'people',
      'birthday-preview',
      draft.calendar,
      draft.year,
      draft.month,
      draft.day,
      draft.leapMonth,
      draft.hourBranch,
    ] as const,
}

export const peopleQuery = () =>
  queryOptions({ queryKey: peopleKeys.list, queryFn: ({ signal }) => listPeople(signal) })

/** The birthdays page in one request: segments, month index and circle counts, all the server's. */
export const birthdaysQuery = () =>
  queryOptions({
    queryKey: peopleKeys.birthdays,
    queryFn: ({ signal }) =>
      call(api.people.birthdays, { query: { view: 'birthdays' } }, { signal }),
  })

/** Everyone the search and the filters leave, a page at a time, in the order asked for. */
export const peopleRowsQuery = (query: Omit<PeopleRowsQuery, 'view'>) =>
  listPages([...peopleKeys.rows, query], (page, signal) =>
    call(api.people.rows, { query: { view: 'list', ...query, ...page } }, { signal }),
  )

/** Whether someone is due a word, and the last time you were in touch with them. */
export const personTouchQuery = (id: PersonId) =>
  queryOptions({
    queryKey: [...peopleKeys.touch, id] as const,
    queryFn: ({ signal }) => call(api.people.touchOf, { params: { id } }, { signal }),
  })

/** Someone due a word, as Today's Get in touch has them. */
export type GetInTouch = z.infer<typeof getInTouchResponse>['people'][number]

/** Everyone due a word on this day, the longest overdue first. */
export const getInTouchQuery = (today: string) =>
  queryOptions({
    queryKey: [...peopleKeys.touch, 'due', today] as const,
    queryFn: async ({ signal }) =>
      (await call(api.people.getInTouch, { query: { view: 'get-in-touch' } }, { signal })).people,
  })

/** The circles, in your order, with how many people are in each. */
export const circlesQuery = () =>
  queryOptions({
    queryKey: peopleKeys.circles,
    queryFn: async ({ signal }) => (await call(api.people.circles, {}, { signal })).circles,
  })

export const birthdayCalendarQuery = (range: { from: string; to: string }) =>
  queryOptions({
    queryKey: peopleKeys.calendar(range),
    queryFn: async ({ signal }) =>
      (await call(api.people.calendar, { query: { view: 'calendar', ...range } }, { signal }))
        .entries,
  })

export const birthdayPreviewQuery = (draft: BirthdayDraft) =>
  queryOptions({
    queryKey: peopleKeys.birthdayPreview(draft),
    queryFn: ({ signal }) => previewBirthday(draft, signal),
  })

export const readPerson = (id: PersonId): Promise<PersonResponse> =>
  call(api.people.get, { params: { id } })

export function createPerson(body: CreatePersonBody): Promise<PersonResponse> {
  return call(api.people.create, { body })
}

/** One with no more than their name. */
export async function quickPerson(name: string, make: MakeOnce) {
  const made = await make(
    'person',
    (id) => createPerson({ id: idFrom(personId, id), name }),
    (there) => patchPerson(there.id, { name }),
  )
  return { id: made.id, title: made.name }
}

export function patchPerson(
  id: PersonId,
  body: UpdatePersonBody,
  how?: CallOptions,
): Promise<PersonResponse> {
  return call(api.people.update, { params: { id }, body }, how)
}

export function deletePerson(id: PersonId): Promise<DeletedResponse> {
  return call(api.people.remove, { params: { id } })
}

/** A person's roles as a whole list; the server replaces the set. */
/** Sends one change to their jobs, and no other of them. */
export async function changeRole(
  id: PersonId,
  change: ListChange<PersonRoleInput & { id: RoleId }>,
  how?: CallOptions,
): Promise<PersonResponse> {
  const { id: itemId, ...role } = change.item
  const params = { id, itemId }
  if (change.do === 'add')
    return call(
      api.people.addRole,
      { params: { id }, body: { id: itemId, ...role, at: change.at } },
      how,
    )
  if (change.do === 'set') return call(api.people.updateRole, { params, body: role }, how)
  return (await call(api.people.removeRole, { params }, how)).person
}

/** The same of their phone numbers, email addresses and links. */
export async function changeChannel(
  id: PersonId,
  change: ListChange<PersonChannel & { id: string }>,
  how?: CallOptions,
): Promise<PersonResponse> {
  const { id: itemId, ...channel } = change.item
  const params = { id, itemId }
  if (change.do === 'add')
    return call(
      api.people.addChannel,
      { params: { id }, body: { id: itemId, ...channel, at: change.at } },
      how,
    )
  if (change.do === 'set') return call(api.people.updateChannel, { params, body: channel }, how)
  return (await call(api.people.removeChannel, { params }, how)).person
}

export function putRoles(id: PersonId, roles: PersonRoleInput[]): Promise<PersonResponse> {
  return call(api.people.putRoles, { params: { id }, body: { roles } })
}

/** The circles as a whole list, in order: one without an id is new. */
export async function putCircles(circles: PutCirclesBody['circles']) {
  return (await call(api.people.putCircles, { body: { circles } })).circles
}

/** How often to be in touch with the people in a circle who have no rhythm of their own. */
export const setCircleTouch = (id: CircleId, touchEvery: TouchEvery | null) =>
  call(api.people.setCircleTouch, { params: { id }, body: { touchEvery } })

/** Not due again until a day, unless you are in touch before it. */
export const touchLater = (id: PersonId, until: string) =>
  call(api.people.touchLater, { params: { id }, body: { until } })

/** Organisations whose name or type matches `q`, for a role's organisation. */
export const organisationSearchQuery = (q: string) =>
  queryOptions({
    queryKey: ['organisations', 'search', q],
    queryFn: async ({ signal }) =>
      (await call(api.organisations.search, { query: { q } }, { signal })).organisations,
  })

/** A new organisation, named where a role is typed. */
export async function createOrganisation(
  id: OrganisationId,
  name: string,
): Promise<OrganisationId> {
  return (await call(api.organisations.create, { body: { id, name } })).id
}
