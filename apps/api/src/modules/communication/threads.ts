import {
  type CommunicationThreadId,
  type NamedParty,
  otherPartyOf,
  partyKey,
  type PartyRef,
  type PartyRole,
  type Channel,
  type Direction,
  type ProjectId,
  type ThreadRow,
  type WorkspaceId,
  YOUR_TURN_DAYS,
} from '@ctws/contracts'
import { addDays, dayIn } from '@ctws/core'
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import {
  keyedPageOf,
  keyedSpan,
  type Page,
  type PageAsked,
  pageOf,
  spanOf,
} from '../../platform/db/page'
import { textMatches } from '../../platform/db/sql'
import { scoped, within } from '../../platform/db/scope'
import { z } from 'zod'
import { rowsOf } from '../../platform/db/raw'
import { daysBetween } from './days'
import { cameIn, dueOn, isLast, rowCameIn, rowWentOut, type Said, waits } from './last'
import type { Namer } from './names'
import { isParty, type CommunicationRow, type StoredParty, type ThreadSummary } from './queries'
import { communications, communicationThreads } from './tables'

/** What the list is narrowed to. All but `awaiting` must hold of one and the same message. */
export type ThreadFilter = {
  with?: PartyRef | undefined
  as?: PartyRole | undefined
  channel?: Channel | undefined
  direction?: Direction | undefined
  projectId?: ProjectId | undefined
  from?: string | undefined
  to?: string | undefined
  awaiting?: boolean
  q?: string | undefined
  sort?: 'newest' | 'oldest' | 'followup' | undefined
  /** Also the number of each month, which takes reading every thread. */
  months?: boolean
}

/** Who the page's search found among the people and organisations, by their own search. */
export type NamedByText = { person: readonly string[]; organisation: readonly string[] }

/**
 * The threads the page's search finds: by the name a thread was given, a subject, the address or
 * name of an address party, or a person or organisation on it that `named` holds.
 */
function searched(workspaceId: WorkspaceId, text: string, named: NamedByText): SQL {
  const party = [
    textMatches(['p.address', 'p.label'], text),
    ...(['person', 'organisation'] as const)
      .filter((type) => named[type].length > 0)
      .map(
        (type) =>
          sql`(p.party_type = ${type} and p.party_id in (${sql.join(
            named[type].map((id) => sql`${id}::uuid`),
            sql`, `,
          )}))`,
      ),
  ]
  return sql`select m.thread_id from communications m
      where ${scoped(communications, workspaceId, 'm')} and ${textMatches(['m.subject'], text)}
    union
    select t.id from communication_threads t
      where ${scoped(communicationThreads, workspaceId, 't')} and ${textMatches(['t.title'], text)}
    union
    select m.thread_id from communications m
      join communication_parties p on p.communication_id = m.id
      where ${scoped(communications, workspaceId, 'm')} and (${sql.join(party, sql` or `)})`
}

/**
 * The threads with a message that meets every filter; none when there is no filter. A subquery
 * of its own, so the planner starts from whichever side is smaller.
 */
function matching(
  workspaceId: WorkspaceId,
  filter: ThreadFilter,
  timezone: string,
): SQL | undefined {
  const dayStarts = (day: string) => sql`${day}::date::timestamp at time zone ${timezone}`
  const all = [
    filter.with && isParty(filter.with),
    filter.as && sql`p.role = ${filter.as}`,
    filter.channel && sql`m.channel = ${filter.channel}`,
    filter.direction && (filter.direction === 'sent' ? rowWentOut('m') : rowCameIn('m')),
    filter.projectId && sql`m.project_id = ${filter.projectId}`,
    filter.from && sql`m.occurred_at >= ${dayStarts(filter.from)}`,
    filter.to && sql`m.occurred_at < ${dayStarts(addDays(filter.to, 1))}`,
  ].filter((c): c is SQL => Boolean(c))
  if (all.length === 0) return undefined
  const parties = filter.with
    ? sql`join communication_parties p on p.communication_id = m.id`
    : sql``
  return sql`select m.thread_id from communications m ${parties}
    where ${scoped(communications, workspaceId, 'm')} and ${sql.join(all, sql` and `)}`
}

const monthRow = z.object({ month: z.string(), count: z.number() })

/** How many threads have `where` of their last message, by its month on the account's calendar. */
async function byMonth(q: Queryable, where: SQL, timezone: string) {
  return rowsOf(
    await q.execute(sql`
      select to_char(communications.occurred_at at time zone ${timezone}, 'YYYY-MM') as month,
        count(*)::int as count
      from communications where ${where}
      group by 1 order by 1 desc`),
    monthRow,
  )
}

/** How many threads all these lists of thread ids hold; all of them, when there is no list. */
async function countThreads(
  q: Queryable,
  workspaceId: WorkspaceId,
  lists: readonly SQL[],
): Promise<number> {
  const among = sql.join(
    lists.map((list) => sql`(select distinct thread_id from (${list}) as found(thread_id))`),
    sql` intersect `,
  )
  const result = await q.execute(
    lists.length > 0
      ? sql`select count(*)::int as total from (${among}) as met`
      : sql`select count(*)::int as total from communication_threads
          where ${scoped(communicationThreads, workspaceId)}`,
  )
  return rowsOf(result, z.object({ total: z.number() }))[0]!.total
}

/** How many threads there are, and how many of them wait. */
async function threadCounts(q: Queryable, workspaceId: WorkspaceId) {
  const result = await q.execute(sql`
    select
      (select count(*)::int from communication_threads
        where ${scoped(communicationThreads, workspaceId)}) as "all",
      (select count(*)::int from communications
        where ${within(scoped(communications, workspaceId), waits('communications'))}) as awaiting`)
  return rowsOf(result, z.object({ all: z.number(), awaiting: z.number() }))[0]!
}

type ListedThreads = Page<CommunicationThreadId> & {
  total: number
  all: number
  counts: { awaiting: number }
  months: { month: string; count: number }[]
}

/**
 * The threads that meet `filter`, each by its last message, a page at a time: newest first unless
 * `sort` says other. Those that wait, asked for with no `sort`, come all of them by follow-up day.
 */
export async function listThreadIds(
  q: Db,
  workspaceId: WorkspaceId,
  filter: ThreadFilter,
  named: NamedByText,
  timezone: string,
  asked: PageAsked,
): Promise<ListedThreads> {
  const match = matching(workspaceId, filter, timezone)
  const threadIn = (ids: SQL) => sql`${communications.threadId} in (${ids})`
  const found = filter.q ? searched(workspaceId, filter.q, named) : undefined
  const where = within(
    scoped(communications, workspaceId),
    filter.awaiting ? waits('communications') : isLast('communications'),
    match && threadIn(match),
    found && threadIn(found),
  )
  const picked = {
    threadId: communications.threadId,
    id: communications.id,
    at: communications.occurredAt,
  }
  const counted = await threadCounts(q, workspaceId)
  const said = { all: counted.all, counts: { awaiting: counted.awaiting } }
  const whole = filter.awaiting && !filter.sort
  const sort = filter.sort ?? (filter.awaiting ? 'followup' : 'newest')
  const waiting = filter.awaiting
    ? sql`select thread_id from communications
        where ${within(scoped(communications, workspaceId), waits('communications'))}`
    : undefined
  const lists = [match, found, waiting].filter((l): l is SQL => l !== undefined)
  const [total, months] = await Promise.all([
    whole ? 0 : countThreads(q, workspaceId, lists),
    filter.months && sort !== 'followup' ? byMonth(q, where, timezone) : [],
  ])

  if (sort === 'followup') {
    const isWaiting = waits('communications')
    const due = sql`case when ${isWaiting} then ${dueOn('communications')} end`
    const since = sql`case when ${isWaiting} then ${communications.occurredAt} end`
    const ordered = q
      .select(picked)
      .from(communications)
      .where(where)
      .orderBy(
        sql`${isWaiting} desc`,
        sql`${due} asc nulls last`,
        sql`${since} asc nulls last`,
        desc(communications.occurredAt),
        asc(picked.id),
      )
    if (whole) {
      const rows = await ordered
      return {
        ...said,
        rows: rows.map((r) => r.threadId),
        page: { limit: asked.limit, nextCursor: null },
        total: rows.length,
        months,
      }
    }
    const span = spanOf(asked)
    const rows = await ordered.limit(span.limit).offset(span.offset)
    const { rows: page, page: info } = pageOf(rows, asked)
    return { ...said, rows: page.map((r) => r.threadId), page: info, total, months }
  }

  if (sort === 'oldest') {
    const span = spanOf(asked)
    const rows = await q
      .select(picked)
      .from(communications)
      .where(where)
      .orderBy(asc(communications.occurredAt), asc(communications.id))
      .limit(span.limit)
      .offset(span.offset)
    const { rows: page, page: info } = pageOf(rows, asked)
    return {
      ...said,
      rows: page.map((r) => r.threadId),
      page: info,
      total,
      months: months.reverse(),
    }
  }
  const span = keyedSpan(asked, { at: communications.occurredAt, id: communications.id })
  const rows = await q
    .select(picked)
    .from(communications)
    .where(and(where, span.after))
    .orderBy(desc(communications.occurredAt), desc(communications.id))
    .limit(span.limit)
  const { rows: page, page: info } = keyedPageOf(rows, asked, (r) => ({ at: r.at, id: r.id }))
  return { ...said, rows: page.map((r) => r.threadId), page: info, total, months }
}

export async function lockThread(
  tx: Tx,
  workspaceId: WorkspaceId,
  id: CommunicationThreadId,
): Promise<void> {
  const [row] = await tx
    .select({ id: communicationThreads.id })
    .from(communicationThreads)
    .where(within(scoped(communicationThreads, workspaceId), eq(communicationThreads.id, id)))
    .for('update')
  if (!row) throw new NotFound('Thread')
}

/** The names these threads were given, by id; one not asked for by hand has none. */
export async function threadTitles(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly CommunicationThreadId[],
): Promise<Map<CommunicationThreadId, string | null>> {
  if (ids.length === 0) return new Map()
  const rows = await q
    .select({ id: communicationThreads.id, title: communicationThreads.title })
    .from(communicationThreads)
    .where(
      within(scoped(communicationThreads, workspaceId), inArray(communicationThreads.id, [...ids])),
    )
  return new Map(rows.map((r) => [r.id, r.title]))
}

/** How a waiting message stands against today, on the account's calendar. */
export function waitingOn(
  message: { occurredAt: Date; said: Said },
  now: Date,
  timezone: string,
): { waitingDays: number; daysToFollowUp: number | null } {
  const today = dayIn(now, timezone)
  return {
    // Never negative: a message may be dated ahead.
    waitingDays: Math.max(daysBetween(dayIn(message.occurredAt, timezone), today), 0),
    daysToFollowUp: message.said.on === null ? null : daysBetween(today, message.said.on),
  }
}

/** Whether the last message of a thread makes it my turn: said so, or by how lately it came in. */
export const isMyTurn = (
  last: { direction: Direction; channel: Channel; said: Said },
  waitingDays: number,
): boolean =>
  last.said.turn === 'me' ||
  (last.said.turn === null && cameIn(last) && waitingDays <= YOUR_TURN_DAYS)

/** Where one party stood the last time they were on the thread. */
function standingIn(roles: ThreadSummary['roles']): ThreadRow['partyRole'] {
  if (roles.length === 0) return null
  return { role: roles.at(-1)!, bccOnly: roles.every((r) => r === 'bcc') }
}

/** The summary of a thread whose messages are all at hand, oldest first. */
export const summaryOf = (messages: readonly CommunicationRow[]): ThreadSummary => ({
  count: messages.length,
  firstSubject: messages[0]!.subject,
  firstChannel: messages[0]!.channel,
  lastId: messages.at(-1)!.id,
  last: messages.at(-1)!,
  roles: [],
})

/**
 * A thread's name from its earliest message: an answer's "Re:" is not part of it, though it be the
 * earliest once its date is changed.
 */
export const threadName = (firstSubject: string | null): string | null =>
  firstSubject?.replace(/^Re: /i, '') ?? null

export function threadRow(
  { last, ...thread }: ThreadSummary,
  customTitle: string | null,
  say: { name: Namer; now: Date; timezone: string },
): ThreadRow {
  const other = otherPartyOf(last.direction, say.name(last.parties))
  const { turn, on } = last.said
  const days = waitingOn(last, say.now, say.timezone)
  return {
    id: last.threadId,
    title: customTitle ?? threadName(thread.firstSubject),
    customTitle,
    titleChannel: thread.firstChannel,
    lastMessageId: last.id,
    lastAt: last.occurredAt.toISOString(),
    direction: last.direction,
    channel: last.channel,
    projectId: last.projectId,
    projectName: last.projectName,
    otherParty: other,
    messageCount: thread.count,
    awaiting:
      turn === 'them' || turn === 'me'
        ? { turn, messageId: last.id, followUpOn: on, ...days }
        : null,
    yourTurn: isMyTurn(last, days.waitingDays),
    partyRole: standingIn(thread.roles),
  }
}

/** Everyone who has been on these messages, each once, with the role they had last. */
export function peopleOf(messages: readonly CommunicationRow[], name: Namer): NamedParty[] {
  const latest = new Map<string, StoredParty>()
  for (const message of messages) {
    for (const p of message.parties) latest.set(partyKey({ ...p, id: p.id! }), p)
  }
  return name([...latest.values()])
}
