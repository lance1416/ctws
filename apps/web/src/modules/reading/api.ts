import {
  api,
  idFrom,
  type CreateReadingItemBody,
  type ReadingItemResponse,
  type UpdateReadingItemBody,
  readingId,
  type ReadingId,
} from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import type { MakeOnce } from '../../platform/forms/saves'
import { call, everyPage } from '../../platform/http/api'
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
): Promise<ReadingItemResponse> {
  return call(api.reading.update, { params: { id }, body })
}

export function deleteReadingItem(id: ReadingId): Promise<void> {
  return call(api.reading.remove, { params: { id } })
}
