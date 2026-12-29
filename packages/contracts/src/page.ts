import { z } from 'zod'

/**
 * Where a list's next page starts. Opaque to callers: they hand back what `nextCursor` said and
 * never build one; the list itself refuses one it did not give out.
 */
const pageCursor = z.string().min(1).max(80)

/**
 * The paging half of a list's query: at most `max` rows, `fallback` when no limit is asked for,
 * starting where `cursor` says.
 */
export const pageQuery = (max: number, fallback: number = max) => ({
  limit: z.coerce.number().int().min(1).max(max).default(fallback),
  cursor: pageCursor.optional(),
})

/** What a page says about itself: the limit it was cut at, and the cursor of the next, if any. */
export const pageInfo = z.object({
  limit: z.number().int().positive(),
  nextCursor: pageCursor.nullable(),
})
export type PageInfo = z.infer<typeof pageInfo>

/** A full list is read a page at a time; this is the most one page of it holds. */
export const LIST_PAGE = 200

/** What a list's own search looks for. */
export const listSearch = z.string().trim().max(200).optional()

const count = z.number().int().nonnegative()

/**
 * What a full list says of its size, on every page: `total` meets the search and the filters,
 * `all` is every item of the area, whatever is asked.
 */
export const listTotals = { total: count, all: count }

/**
 * How many rows each month has, of those that meet the search and the filters, for the head of a
 * month; months are the account's. Empty when the order asked for has no months.
 */
export const monthCounts = z.array(z.object({ month: z.string(), count }))
