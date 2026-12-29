import {
  FINISHED_READING_STATUSES,
  READING_KINDS,
  READING_STATUSES,
  calendarDate,
  projectId,
  readingId,
  type CalendarEntry,
  type ProjectId,
  type ReadingId,
  type ReadingStatus,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import { sqlValues, textMatches } from '../../platform/db/sql'
import { dayEntry } from '../../shell/calendar'
import { projectNameSql } from '../../shell/projects'
import { finishedIn } from './finished'
import { readingItems } from './tables'
import { NotFound } from '../../platform/errors'
import { type Page, type PageAsked, pageOf, spanOf } from '../../platform/db/page'

type ReadingItem = typeof readingItems.$inferSelect

/** An item with the name of the project it is filed under, and since when it is as it is. */
export type ReadingItemRow = ReadingItem & { projectName: string | null; statusSince: Date }

/**
 * When the item last took the status it has: "Since Sep 30" on a card, started
 * and finished on its page. Its log says; one never changed has had its status since it was added.
 * Correlated through the literal `reading_items`: a drizzle column would render unqualified.
 */
const statusSinceSql = sql<string | null>`(
  select max(e.occurred_at) from events e
  where e.object_type = 'reading' and e.object_id = reading_items.id
    and e.type = 'field_changed' and e.payload->>'field' = 'status'
    and e.payload->>'to' = reading_items.status
)`

const withProject = {
  item: readingItems,
  projectName: projectNameSql(readingItems.projectId),
  statusSince: statusSinceSql,
}

// A deleted project is kept on the row for history, but the page names only a live one.
const rowOf = (r: {
  item: ReadingItem
  projectName: string | null
  statusSince: string | Date | null
}): ReadingItemRow => ({
  ...r.item,
  projectId: r.projectName === null ? null : r.item.projectId,
  projectName: r.projectName,
  statusSince: r.statusSince === null ? r.item.createdAt : new Date(r.statusSince),
})

/** What a text finds an item by: its titles, its author or its address. */
const readingText = (text: string) =>
  textMatches(
    [
      'reading_items.title',
      'reading_items.fetched_title',
      'reading_items.author',
      'reading_items.url',
    ],
    text,
  )

/** Items filed under no project, or under one that is gone. */
const unfiledNow = () =>
  sql`not exists (
    select 1 from projects p where p.id = ${readingItems.projectId} and p.deleted_at is null
  )`

/** What the list is narrowed to, and the order asked for. */
export type ReadingFilter = {
  unfiled?: boolean
  q?: string | undefined
  status?: ReadingStatus | undefined
  kind?: (typeof READING_KINDS)[number] | undefined
  projectId?: ProjectId | undefined
  sort?: 'added' | 'title' | undefined
}

/** The page's groups, in the order it heads them. */
const GROUPS = ['reading', 'todo', 'done', 'dropped'] as const

const inGroupOrder = sql`array_position(array[${sqlValues(GROUPS)}], ${readingItems.status})`

/** What an item is filed under by title: the name the list shows for it. */
const titled = sql`lower(coalesce(${readingItems.title}, ${readingItems.fetchedTitle}, ${readingItems.url}))`

const tally = z.object({
  status: z.enum(READING_STATUSES),
  kind: z.enum(READING_KINDS),
  n: z.number(),
})

/** How many of the items `where` leaves there are, by state and kind. */
async function tallied(q: Queryable, where: SQL) {
  const rows = rowsOf(
    await q.execute(sql`
      select status, kind, count(*)::int as n from reading_items
      where ${where} group by status, kind`),
    tally,
  )
  const sum = (is: (r: (typeof rows)[number]) => boolean) =>
    rows.filter(is).reduce((n, r) => n + r.n, 0)
  const byStatus = (status: ReadingStatus) => sum((r) => r.status === status)
  return {
    total: sum(() => true),
    states: {
      todo: byStatus('todo'),
      reading: byStatus('reading'),
      done: byStatus('done'),
      dropped: byStatus('dropped'),
    },
    kinds: { link: sum((r) => r.kind === 'link'), book: sum((r) => r.kind === 'book') },
  }
}

/** Newest first unless sorted: what was just saved is what you are reaching for. */
export async function listReadingItems(
  q: Queryable,
  workspaceId: WorkspaceId,
  filter: ReadingFilter,
  asked: PageAsked,
) {
  const span = spanOf(asked)
  const everything = scoped(readingItems, workspaceId)
  const where = within(
    everything,
    filter.unfiled ? unfiledNow() : undefined,
    filter.q ? readingText(filter.q) : undefined,
    filter.status ? eq(readingItems.status, filter.status) : undefined,
    filter.kind ? eq(readingItems.kind, filter.kind) : undefined,
    // A project that is gone holds nothing: its items read as filed under none.
    filter.projectId
      ? and(eq(readingItems.projectId, filter.projectId), sql`not ${unfiledNow()}`)
      : undefined,
  )
  const newest = [desc(readingItems.createdAt), desc(readingItems.id)]
  const order =
    filter.sort === 'title'
      ? [sql`${inGroupOrder}`, sql`${titled} asc`, asc(readingItems.id)]
      : filter.sort === 'added'
        ? [sql`${inGroupOrder}`, ...newest]
        : newest
  const [rows, kept, whole] = await Promise.all([
    q
      .select(withProject)
      .from(readingItems)
      .where(where)
      .orderBy(...order)
      .limit(span.limit)
      .offset(span.offset),
    tallied(q, where),
    tallied(q, everything),
  ])
  const { rows: page, ...info } = pageOf(rows, asked)
  return {
    rows: page.map(rowOf),
    ...info,
    total: kept.total,
    all: whole.total,
    groups: kept.states,
    counts: { ...whole.states, ...whole.kinds },
  }
}

/** What was marked done in a window, the latest first. */
export async function listFinishedReading(
  q: Queryable,
  workspaceId: WorkspaceId,
  window: { from: Date; to: Date },
): Promise<ReadingItemRow[]> {
  const rows = await q
    .select(withProject)
    .from(readingItems)
    .innerJoin(
      sql`(${finishedIn(workspaceId, window)}) as finished`,
      sql`finished.id = ${readingItems.id}`,
    )
    .where(scoped(readingItems, workspaceId))
    .orderBy(sql`finished.at desc`, desc(readingItems.id))
  return rows.map(rowOf)
}

/** One live item in this workspace. Missing, deleted and foreign ids all read as not found. */
export async function getReadingItem(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: ReadingId,
): Promise<ReadingItemRow> {
  const [row] = await q
    .select(withProject)
    .from(readingItems)
    .where(within(scoped(readingItems, workspaceId), eq(readingItems.id, id)))
  if (!row) throw new NotFound('Reading item')
  return rowOf(row)
}

/** `getReadingItem`, with the row locked first, so an edit checks the kind it then writes to. */
export async function lockReadingItem(
  tx: Tx,
  workspaceId: WorkspaceId,
  id: ReadingId,
): Promise<ReadingItemRow> {
  const [row] = await tx
    .select({ id: readingItems.id })
    .from(readingItems)
    .where(within(scoped(readingItems, workspaceId), eq(readingItems.id, id)))
    .for('update')
  if (!row) throw new NotFound('Reading item')
  return getReadingItem(tx, workspaceId, id)
}

/** By title, fetched title, author or url: an untitled link is remembered by its host. */
export async function searchReadingItems(
  q: Queryable,
  workspaceId: WorkspaceId,
  query: string,
  asked: PageAsked,
): Promise<Page<ReadingItemRow>> {
  const span = spanOf(asked)
  const rows = await q
    .select(withProject)
    .from(readingItems)
    .where(within(scoped(readingItems, workspaceId), readingText(query)))
    .orderBy(desc(readingItems.createdAt), desc(readingItems.id))
    .limit(span.limit)
    .offset(span.offset)
  const { rows: page, ...info } = pageOf(rows, asked)
  return { rows: page.map(rowOf), ...info }
}

/** Unfinished items on the day they are planned for, for the shell's calendar. */
export async function readingEntries(
  q: Queryable,
  workspaceId: WorkspaceId,
  range: { from: string; to: string },
): Promise<CalendarEntry[]> {
  const result = await q.execute(sql`
    select
      r.id,
      r.plan_on as day,
      -- An untitled link shows the title fetched from its page, else its url, as everywhere else.
      coalesce(r.title, r.fetched_title, r.url) as title,
      r.project_id as "projectId",
      ${projectNameSql(sql`r.project_id`)} as "projectName"
    from reading_items r
    where ${scoped(readingItems, workspaceId, 'r')}
      and r.plan_on is not null
      and r.status not in (${sqlValues(FINISHED_READING_STATUSES)})
      and r.plan_on between ${range.from}::date and ${range.to}::date
    order by r.plan_on, title
  `)
  const row = z.object({
    id: readingId,
    day: calendarDate,
    title: z.string(),
    projectId: projectId.nullable(),
    projectName: z.string().nullable(),
  })
  return rowsOf(result, row).map((r) =>
    dayEntry({
      ...r,
      projectId: r.projectName === null ? null : r.projectId,
      type: 'reading',
      kind: 'to-read',
    }),
  )
}
