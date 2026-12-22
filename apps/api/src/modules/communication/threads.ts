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
import { asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { keyedPageOf, keyedSpan, type Page, type PageAsked } from '../../platform/db/page'
import { scoped, within } from '../../platform/db/scope'
import { z } from 'zod'
import { rowsOf } from '../../platform/db/raw'
import { daysBetween } from './days'
import { isLast, waits } from './last'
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
    filter.direction && sql`m.direction = ${filter.direction}`,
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

/** How many threads there are, or how many of them `match` finds. */
async function countThreads(
  q: Queryable,
  workspaceId: WorkspaceId,
  match: SQL | undefined,
): Promise<number> {
  const result = await q.execute(
    match
      ? sql`select count(distinct thread_id)::int as total from (${match}) found`
      : sql`select count(*)::int as total from communication_threads
          where ${scoped(communicationThreads, workspaceId)}`,
  )
  return rowsOf(result, z.object({ total: z.number() }))[0]!.total
}

/**
 * The threads that meet `filter`, each by its last message: newest first a page at a time, or,
 * of those that wait, all of them by follow-up day.
 */
export async function listThreadIds(
  q: Db,
  workspaceId: WorkspaceId,
  filter: ThreadFilter,
  timezone: string,
  asked: PageAsked,
): Promise<Page<CommunicationThreadId> & { total: number }> {
  const match = matching(workspaceId, filter, timezone)
  const among = match && sql`${communications.threadId} in (${match})`
  const picked = {
    threadId: communications.threadId,
    id: communications.id,
    at: communications.occurredAt,
  }
  if (filter.awaiting) {
    const rows = await q
      .select(picked)
      .from(communications)
      .where(within(scoped(communications, workspaceId), waits('communications'), among))
      .orderBy(asc(communications.followUpOn), asc(communications.occurredAt), asc(picked.id))
    return {
      rows: rows.map((r) => r.threadId),
      page: { limit: asked.limit, nextCursor: null },
      total: rows.length,
    }
  }
  const span = keyedSpan(asked, { at: communications.occurredAt, id: communications.id })
  const [rows, total] = await Promise.all([
    q
      .select(picked)
      .from(communications)
      .where(
        within(scoped(communications, workspaceId), isLast('communications'), among, span.after),
      )
      .orderBy(desc(communications.occurredAt), desc(communications.id))
      .limit(span.limit),
    countThreads(q, workspaceId, match),
  ])
  const { rows: page, page: info } = keyedPageOf(rows, asked, (r) => ({ at: r.at, id: r.id }))
  return { rows: page.map((r) => r.threadId), page: info, total }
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
  message: { occurredAt: Date; followUpOn: string | null },
  now: Date,
  timezone: string,
): { waitingDays: number; daysToFollowUp: number | null } {
  const today = dayIn(now, timezone)
  return {
    // Never negative: a message may be dated ahead.
    waitingDays: Math.max(daysBetween(dayIn(message.occurredAt, timezone), today), 0),
    daysToFollowUp: message.followUpOn === null ? null : daysBetween(today, message.followUpOn),
  }
}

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

export function threadRow(
  { last, ...thread }: ThreadSummary,
  customTitle: string | null,
  say: { name: Namer; now: Date; timezone: string },
): ThreadRow {
  const other = otherPartyOf(last.direction, say.name(last.parties))
  return {
    id: last.threadId,
    title: customTitle ?? thread.firstSubject,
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
    awaiting: last.waits
      ? {
          messageId: last.id,
          followUpOn: last.followUpOn,
          ...waitingOn(last, say.now, say.timezone),
        }
      : null,
    yourTurn:
      last.direction === 'received' &&
      waitingOn(last, say.now, say.timezone).waitingDays <= YOUR_TURN_DAYS,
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
