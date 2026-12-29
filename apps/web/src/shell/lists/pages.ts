import type { PageInfo } from '@ctws/contracts'
import { hashKey, infiniteQueryOptions, type QueryKey } from '@tanstack/react-query'

/** A page of a list that says its size: `total` meets the search and filters, `all` is every one. */
type ListPage = { total: number; all: number; page: PageInfo }

/**
 * A whole list, read a page at a time as its end comes near. Its key ends with what it asks for.
 * Another search keeps the rows on show until its own come, so that typing does not blink; under
 * another filter or order they would not be what was asked for.
 */
export const listPages = <P extends ListPage>(
  queryKey: readonly [...QueryKey, { q?: string | undefined }],
  read: (cursor: { cursor?: string }, signal: AbortSignal) => Promise<P>,
) =>
  infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam, signal }) => read(pageParam ? { cursor: pageParam } : {}, signal),
    initialPageParam: '',
    getNextPageParam: (last) => last.page.nextCursor,
    placeholderData: (rows, was) =>
      was && hashKey(butSearch(was.queryKey)) === hashKey(butSearch(queryKey)) ? rows : undefined,
  })

const butSearch = (key: QueryKey): QueryKey => {
  const asked = key.at(-1)
  return typeof asked === 'object' ? [...key.slice(0, -1), { ...asked, q: undefined }] : key
}

/** What `MoreRows` needs of such a list that shows `shown` rows. */
export function moreOf(
  list: {
    data: { pages: ListPage[] } | undefined
    isPlaceholderData: boolean
    isFetchingNextPage: boolean
    isFetchNextPageError: boolean
    fetchNextPage: () => Promise<unknown>
  },
  shown: number,
) {
  // Another search's rows, still on show, have no more to read.
  const last = list.isPlaceholderData ? undefined : list.data?.pages.at(-1)
  return {
    shown,
    // The end is where there is no next page, whatever was added or taken away since the first.
    total: last?.page.nextCursor ? Math.max(last.total, shown + 1) : shown,
    page: last?.page.limit ?? 0,
    loading: list.isFetchingNextPage,
    failed: list.isFetchNextPageError,
    onMore: () => void list.fetchNextPage(),
  }
}
