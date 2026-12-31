import {
  api,
  type DeletedResponse,
  type CommunicationId,
  type CommunicationResponse,
  type CommunicationThreadId,
  type CreateCommunicationBody,
  type PersonId,
  type ReplyBody,
  type ThreadListQuery,
  type UpdateCommunicationBody,
} from '@ctws/contracts'
import { hashKey, keepPreviousData, queryOptions } from '@tanstack/react-query'
import { call, type CallOptions, everyPage } from '../../platform/http/api'
import { listPages } from '../../shell/lists'
import { quickPerson } from '../people'
import type { FormParty } from './logic/parties'

/** This module's query keys. Every one starts with `'communication'`, so `all` reaches each. */
export const communicationKeys = {
  all: ['communication'] as const,
  awaiting: ['communication', 'awaiting'] as const,
  followUps: ['communication', 'followups'] as const,
  threads: ['communication', 'threads'] as const,
  thread: (id: string) => ['communication', 'thread', id] as const,
  one: (id: string) => ['communication', 'one', id] as const,
}

/** One day's messages, newest first, for its wrap-up. */
export const dayMessagesQuery = (day: string) =>
  queryOptions({
    queryKey: ['communication', 'day', day] as const,
    queryFn: async ({ signal }) =>
      (await call(api.communication.day, { query: { view: 'day', day } }, { signal })).messages,
  })

/** The last message of every thread that waits, the soonest follow-up first. */
export const awaitingQuery = () =>
  queryOptions({
    queryKey: communicationKeys.awaiting,
    queryFn: async ({ signal }) =>
      (await call(api.communication.awaiting, { query: { view: 'awaiting' } }, { signal }))
        .awaiting,
  })

/** Those to follow up, answer or call back by today, for Today; by `to`, for a calendar. */
export const followUpsQuery = (to?: string) =>
  queryOptions({
    queryKey: [...communicationKeys.followUps, to ?? 'today'] as const,
    queryFn: async ({ signal }) =>
      (
        await call(
          api.communication.followUps,
          { query: { view: 'followups', ...(to ? { to } : {}) } },
          { signal },
        )
      ).awaiting,
  })

/**
 * The threads the filters leave, newest first: the first `limit`, or every one. A change of
 * filters keeps the rows on show until the new ones come, so the page does not blink.
 */
export const threadsQuery = (query: ThreadListQuery, every = false, limit = 50) =>
  queryOptions({
    queryKey: [...communicationKeys.threads, query, every ? 'every' : limit] as const,
    queryFn: async ({ signal }) => {
      if (!every) return call(api.communication.threads, { query: { ...query, limit } }, { signal })
      const pages = await everyPage(
        (cursor) =>
          call(
            api.communication.threads,
            { query: { ...query, ...(cursor ? { cursor } : {}) } },
            { signal },
          ),
        signal,
      )
      return { ...pages[0]!, threads: pages.flatMap((p) => p.threads) }
    },
    // More of the same list keeps the rows there are; other filters' rows are not this list's.
    placeholderData: (rows, was) =>
      was && hashKey([was.queryKey[2]]) === hashKey([query]) ? rows : undefined,
  })

/** Every thread the search and the filters leave, a page at a time, in the order asked for. */
export const threadPagesQuery = (query: ThreadListQuery) =>
  listPages([...communicationKeys.threads, 'pages', query], (page, signal) =>
    call(api.communication.threads, { query: { ...query, ...page, months: 'true' } }, { signal }),
  )

/** How many threads there are, and how many wait: any page says both. */
export const threadTotalsQuery = () => threadsQuery({}, false, 1)

export const threadQuery = (id: CommunicationThreadId) =>
  queryOptions({
    queryKey: communicationKeys.thread(id),
    queryFn: ({ signal }) => call(api.communication.thread, { params: { id } }, { signal }),
  })

/**
 * Whether a thread that waited no longer does, as the server has it now: it alone knows what an
 * older message said of whose turn it was. False when it cannot be read.
 */
export const waitEnded = (id: CommunicationThreadId): Promise<boolean> =>
  call(api.communication.thread, { params: { id } }).then(
    (t) => !t.thread.awaiting,
    () => false,
  )

/** Everyone on a thread, with how many, for the With filter. */
export const partiesQuery = (q: string) =>
  queryOptions({
    queryKey: ['communication', 'parties', q] as const,
    queryFn: async ({ signal }) =>
      (await call(api.communication.parties, { query: q ? { q } : {} }, { signal })).parties,
    placeholderData: keepPreviousData,
  })

/** "Add to «…»?": a thread with one of these parties and the same subject, if there is one. */
export const suggestionQuery = (subject: string, parties: readonly string[]) =>
  queryOptions({
    queryKey: ['communication', 'suggestion', subject, parties] as const,
    queryFn: async ({ signal }) =>
      (
        await call(
          api.communication.suggestThread,
          { query: { subject, parties: parties.join(',') } },
          { signal },
        )
      ).thread,
    enabled: subject.trim() !== '' && parties.length > 0,
  })

/** Where one message could be added: threads with its people first. */
export const choicesQuery = (messageId: CommunicationId, q: string) =>
  queryOptions({
    queryKey: ['communication', 'choices', messageId, q] as const,
    queryFn: ({ signal }) =>
      call(
        api.communication.threadChoices,
        { query: { messageId, ...(q ? { q } : {}) } },
        { signal },
      ),
    placeholderData: keepPreviousData,
  })

/** The person whose email this is, if anyone's. */
export const addressPersonQuery = (address: string) =>
  queryOptions({
    queryKey: ['communication', 'address', address.toLowerCase()] as const,
    queryFn: async ({ signal }) =>
      (await call(api.communication.addressPerson, { query: { address } }, { signal })).person,
    staleTime: 60_000,
  })

export const messageQuery = (id: CommunicationId) =>
  queryOptions({
    queryKey: communicationKeys.one(id),
    queryFn: ({ signal }) => call(api.communication.get, { params: { id } }, { signal }),
  })

export const readMessage = (id: CommunicationId): Promise<CommunicationResponse> =>
  call(api.communication.get, { params: { id } })

export function logMessage(body: CreateCommunicationBody): Promise<CommunicationResponse> {
  return call(api.communication.create, { body })
}

export function patchMessage(
  id: CommunicationId,
  body: UpdateCommunicationBody,
  how?: CallOptions,
): Promise<CommunicationResponse> {
  return call(api.communication.update, { params: { id }, body }, how)
}

/** The next message of a thread, answering this one. */
export function logReply(id: CommunicationId, body: ReplyBody): Promise<CommunicationResponse> {
  return call(api.communication.reply, { params: { id }, body })
}

export function renameThread(id: CommunicationThreadId, title: string | null, how?: CallOptions) {
  return call(api.communication.renameThread, { params: { id }, body: { title } }, how)
}

/** Every record with this address becomes this person. */
export function assignAddress(address: string, personId: PersonId) {
  return call(api.communication.assignAddress, { body: { address, personId } })
}

export function deleteMessage(id: CommunicationId): Promise<DeletedResponse> {
  return call(api.communication.remove, { params: { id } })
}

/** Makes those on a message who are only a name yet, each under the id they have there: asked again, it is the same person. */
export async function makeNew(parties: readonly FormParty[]) {
  for (const p of parties)
    if (p.type === 'person' && p.isNew) await quickPerson(p.name, (_, create) => create(p.id))
}
