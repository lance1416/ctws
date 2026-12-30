import {
  api,
  idFrom,
  type CreateReadingItemBody,
  type ReadingItemResponse,
  type ReadingListQuery,
  type UpdateReadingItemBody,
  readingId,
  type ReadingId,
} from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import type { MakeOnce } from '../../platform/forms/saves'
import { call, type CallOptions, everyPage } from '../../platform/http/api'
import { listPages } from '../../shell/lists'
import { readingLabel } from './logic/item'
import { isReadingUrl } from './logic/readingUrl'

/** This module's query keys. Every one starts with `'reading'`, so `all` reaches each of them. */
export const readingKeys = {
  all: ['reading'] as const,
  list: (unfiled: boolean) => ['reading', 'list', unfiled ? 'unfiled' : 'all'] as const,
  calendar: (range: { from: string; to: string }) =>
    ['reading', 'calendar', range.from, range.to] as const,
}

/** The whole list, or only what belongs to no project. */
export const readingQuery = ({ unfiled = false }: { unfiled?: boolean } = {}) =>
  queryOptions({
    queryKey: readingKeys.list(unfiled),
    queryFn: async ({ signal }) =>
      (
        await everyPage(
          (cursor) =>
            call(
              api.reading.list,
              { query: { ...(unfiled ? { unfiled: 'true' } : {}), cursor } },
              { signal },
            ),
          signal,
        )
      ).flatMap((p) => p.reading),
  })

/**
 * Every item the search and the filters leave, a page at a time: being read, to read, finished,
 * dropped, each part in the order asked for.
 */
export const readingPagesQuery = (
  query: Omit<ReadingListQuery, 'view' | 'cursor' | 'limit' | 'unfiled'>,
) =>
  listPages([...readingKeys.all, 'pages', query], (page, signal) =>
    call(api.reading.list, { query: { view: 'list', ...query, ...page } }, { signal }),
  )

/** How many items there are. */
export const readingTotalQuery = () =>
  queryOptions({
    queryKey: [...readingKeys.all, 'total'] as const,
    queryFn: async ({ signal }) =>
      (await call(api.reading.list, { query: { limit: 1 } }, { signal })).all,
  })

/** What was marked finished on a day, the latest first, for its wrap-up. */
export const finishedReadingQuery = (day: string) =>
  queryOptions({
    queryKey: ['reading', 'finished', day] as const,
    queryFn: async ({ signal }) =>
      (await call(api.reading.finished, { query: { view: 'finished', day } }, { signal })).reading,
  })

/** Calendar entries; the day is the server's, in the account's zone. */
export const readingCalendarQuery = (range: { from: string; to: string }) =>
  queryOptions({
    queryKey: readingKeys.calendar(range),
    queryFn: async ({ signal }) =>
      (await call(api.reading.calendar, { query: { view: 'calendar', ...range } }, { signal }))
        .entries,
  })

export const readReadingItem = (id: ReadingId): Promise<ReadingItemResponse> =>
  call(api.reading.get, { params: { id } })

export function createReadingItem(body: CreateReadingItemBody): Promise<ReadingItemResponse> {
  return call(api.reading.create, { body })
}

/** A link where it is one, else a book by its title. */
export async function quickReading(text: string, make: MakeOnce) {
  const said = isReadingUrl(text)
    ? ({ kind: 'link', url: text } as const)
    : ({ kind: 'book', title: text } as const)
  const { kind, ...words } = said
  const made = await make(
    kind,
    (id) => createReadingItem({ id: idFrom(readingId, id), ...said }),
    (there) => patchReadingItem(there.id, words),
  )
  return { id: made.id, title: readingLabel(made) }
}

export function patchReadingItem(
  id: ReadingId,
  body: UpdateReadingItemBody,
  how?: CallOptions,
): Promise<ReadingItemResponse> {
  return call(api.reading.update, { params: { id }, body }, how)
}

export function deleteReadingItem(id: ReadingId): Promise<void> {
  return call(api.reading.remove, { params: { id } })
}
