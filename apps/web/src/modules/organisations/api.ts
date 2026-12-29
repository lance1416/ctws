import {
  api,
  type CreateOrganisationBody,
  type OrganisationId,
  type OrganisationResponse,
  type UpdateOrganisationBody,
  type LastContact,
} from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import { call, everyPage } from '../../platform/http/api'

/** This module's query keys. Every one starts with `'organisations'`, so `all` reaches each. */
export const organisationKeys = {
  all: ['organisations'] as const,
  list: ['organisations', 'list'] as const,
  overview: ['organisations', 'overview'] as const,
  lastContacts: ['organisations', 'last-contacts'] as const,
  at: (id: OrganisationId) => ['organisations', 'at', id] as const,
}

async function listOrganisations(signal: AbortSignal): Promise<OrganisationResponse[]> {
  const pages = await everyPage(
    (cursor) => call(api.organisations.list, { query: { cursor } }, { signal }),
    signal,
  )
  return pages.flatMap((p) => p.organisations)
}

/** Every organisation, by name; the sidebar and the page read them from here. */
export const organisationsQuery = () =>
  queryOptions({
    queryKey: organisationKeys.list,
    queryFn: ({ signal }) => listOrganisations(signal),
  })

/** Each type with its count, and how many in all. */
export const overviewQuery = () =>
  queryOptions({
    queryKey: organisationKeys.overview,
    queryFn: ({ signal }) =>
      call(api.organisations.overview, { query: { view: 'overview' } }, { signal }),
  })

/** An organisation's last exchange, null before the first, and what comes next with it. */
export type Contact = Omit<LastContact, 'lastContact'> & {
  lastContact: LastContact['lastContact'] | null
}

/**
 * The last exchange with each organisation, however long ago, and whether it was lately; and
 * those with only a meeting to come.
 */
export const lastContactsQuery = () =>
  queryOptions({
    queryKey: organisationKeys.lastContacts,
    queryFn: async ({ signal }): Promise<Contact[]> => {
      const query = { view: 'last-contacts' } as const
      const read = await call(api.communication.lastContacts, { query }, { signal })
      return [
        ...read.contacts,
        ...read.coming.map((c) => ({ ...c, lastContact: null, recent: false })),
      ]
    },
  })

export const readOrganisation = (id: OrganisationId): Promise<OrganisationResponse> =>
  call(api.organisations.get, { params: { id } })

/** The one an address leads to: for one merged into another, the one that stayed. */
export const organisationAtQuery = (id: OrganisationId) =>
  queryOptions({
    queryKey: organisationKeys.at(id),
    queryFn: ({ signal }) => call(api.organisations.get, { params: { id } }, { signal }),
  })

export function createOrganisation(body: CreateOrganisationBody): Promise<OrganisationResponse> {
  return call(api.organisations.create, { body })
}

export function patchOrganisation(
  id: OrganisationId,
  body: UpdateOrganisationBody,
): Promise<OrganisationResponse> {
  return call(api.organisations.update, { params: { id }, body })
}

export function deleteOrganisation(id: OrganisationId): Promise<void> {
  return call(api.organisations.remove, { params: { id } })
}
