import { z } from 'zod'
import { fileId, personId, projectId, readingId } from './id'
import { askedDay, calendarDate, instant, nameText, patchOf, titleText, viewQuery } from './common'
import { LIST_PAGE, pageInfo, pageQuery, listSearch, listTotals } from './page'

/**
 * Reading comes in two kinds: a link has a url, a book has an author and no url. A link's title
 * may be absent, since capturing one is pasting a url; the list shows the address until it is
 * named.
 */

export const READING_KINDS = ['link', 'book'] as const

/** To read, reading, finished, dropped. */
export const READING_STATUSES = ['todo', 'reading', 'done', 'dropped'] as const
const readingStatus = z.enum(READING_STATUSES)
export type ReadingStatus = z.infer<typeof readingStatus>

/** Off the list and off the calendar: read to the end, or given up. */
export const FINISHED_READING_STATUSES = [
  'done',
  'dropped',
] as const satisfies readonly ReadingStatus[]

/** Whether the item is off the list. */
export const readingIsFinished = (status: ReadingStatus): boolean =>
  (FINISHED_READING_STATUSES as readonly ReadingStatus[]).includes(status)

const readingTitle = titleText
// http(s) only: the list renders the url as a link someone will click.
const readingUrl = z
  .url()
  .max(2000)
  .refine((u) => /^https?:\/\//i.test(u), { message: 'expected an http(s) url' })
const author = nameText

export const readingParams = z.object({ id: readingId }).strict()

/** What capture has: a pasted url, or a typed title. The rest is edited afterwards. */
/** `id` is named by the page: a create sent again with it makes no other. */
export const createReadingItemBody = z.discriminatedUnion('kind', [
  z.object({ id: readingId.optional(), kind: z.literal('link'), url: readingUrl }).strict(),
  z.object({ id: readingId.optional(), kind: z.literal('book'), title: readingTitle }).strict(),
])
export type CreateReadingItemBody = z.infer<typeof createReadingItemBody>

/** `kind` cannot change: a link does not become a book. */
export const updateReadingItemBody = patchOf({
  title: readingTitle.nullable(),
  url: readingUrl,
  author: author.nullable(),
  status: readingStatus,
  projectId: projectId.nullable(),
  /** Who recommended it: a field, one person. */
  recommendedById: personId.nullable(),
  planOn: calendarDate.nullable(),
})
export type UpdateReadingItemBody = z.infer<typeof updateReadingItemBody>

export const readingItemResponse = z.object({
  id: readingId,
  kind: z.enum(READING_KINDS),
  title: z.string().nullable(),
  url: z.string().nullable(),
  author: z.string().nullable(),
  status: readingStatus,
  /** The day you mean to finish it by: a plan, not a deadline. */
  planOn: calendarDate.nullable(),
  projectId: projectId.nullable(),
  projectName: z.string().nullable(),
  recommendedBy: z
    .object({
      id: personId,
      name: z.string(),
      initials: z.string(),
      /** Their photo, read at `/avatars/:id`; null shows the initials. */
      avatarId: fileId.nullable(),
      /** Deleted since: the name is the one they had, and they have no page. */
      deleted: z.literal(true).optional(),
    })
    .nullable(),
  /** What the page itself says, kept apart from `title`; a title someone typed wins. */
  fetchedTitle: z.string().nullable(),
  fetchedSummary: z.string().nullable(),
  /** When it took the status it has: started reading, finished, set aside. */
  statusSince: instant,
  createdAt: instant,
  updatedAt: instant,
})
export type ReadingItemResponse = z.infer<typeof readingItemResponse>

const count = z.number().int().nonnegative()
const byStatus = z.object({ todo: count, reading: count, done: count, dropped: count })

export const readingItemsResponse = z.object({
  reading: z.array(readingItemResponse),
  ...listTotals,
  /** Of `total`, how many in each state: the group heads. */
  groups: byStatus,
  /** Each filter's own number, the same whatever is asked. */
  counts: byStatus.extend({ link: count, book: count }),
  page: pageInfo,
})

/** What was marked finished on one day of the account's, the latest first. */
export const finishedReadingQuery = viewQuery('finished', { day: askedDay })
export const finishedReadingResponse = z.object({ reading: z.array(readingItemResponse) })

/** Reading as a search finds it: what each item is called, without the summary of its page. */
export const readingSearchResponse = z.object({
  reading: z.array(readingItemResponse.omit({ fetchedSummary: true })),
  page: pageInfo,
})

export const readingListQuery = z
  .object({
    /** Says it is the list's `q`: `?q=` alone is the search view. */
    view: z.literal('list').optional(),
    /** Only the items on no project. */
    unfiled: z.enum(['true', 'false']).optional(),
    /** In the title, the author or the address. */
    q: listSearch,
    status: readingStatus.optional(),
    kind: z.enum(READING_KINDS).optional(),
    projectId: projectId.optional(),
    /**
     * With it, the rows come grouped as the page heads them (reading, to read, finished,
     * dropped), and in each group `added` is the latest first and `title` is A to Z.
     */
    sort: z.enum(['added', 'title']).optional(),
    ...pageQuery(LIST_PAGE),
  })
  .strict()
  .refine((q) => q.q === undefined || q.view === 'list', {
    message: 'the list is searched with `view=list`',
    path: ['q'],
  })
export type ReadingListQuery = z.input<typeof readingListQuery>
