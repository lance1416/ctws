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
} from '@ctws/contracts'
import { addDays, dayIn } from '@ctws/core'
import { asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { keyedPageOf, keyedSpan, type Page, type PageAsked } from '../../platform/db/page'
import { scoped, within } from '../../platform/db/scope'
import { daysBetween } from './days'
import { isLast, waits } from './last'
import type { Namer } from './names'
import type { CommunicationRow, StoredParty } from './queries'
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

/** The party row `p` is the one named. */
export const isParty = (ref: PartyRef): SQL =>
  ref.type === 'address'
    ? sql`p.party_type = 'address' and lower(p.address) = lower(${ref.address})`
    : sql`p.party_type = ${ref.type} and p.party_id = ${ref.id}`

/** The thread of the listed row has a message that meets every filter. */
function someMessage(filter: ThreadFilter, timezone: string): SQL | undefined {
  const dayStarts = (day: string) => sql`${day}::date::timestamp at time zone ${timezone}`
  const all = [
    filter.with &&
      sql`exists (select 1 from communication_parties p
        where p.communication_id = m.id and ${isParty(filter.with)}
          ${filter.as ? sql`and p.role = ${filter.as}` : sql``})`,
    filter.channel && sql`m.channel = ${filter.channel}`,
    filter.direction && sql`m.direction = ${filter.direction}`,
    filter.projectId && sql`m.project_id = ${filter.projectId}`,
    filter.from && sql`m.occurred_at >= ${dayStarts(filter.from)}`,
    filter.to && sql`m.occurred_at < ${dayStarts(addDays(filter.to, 1))}`,
  ].filter((c): c is SQL => Boolean(c))
  if (all.length === 0) return undefined
  return sql`exists (select 1 from communications m
    where m.thread_id = ${communications.threadId} and ${sql.join(all, sql` and `)})`
}

/**
 * The threads that meet `filter`, each by its last message: newest first a page at a time, or,
 * of those that wait, all of them by follow-up day.
 */
export async function listThreadIds(
  q: Queryable,
  workspaceId: WorkspaceId,
  filter: ThreadFilter,
  timezone: string,
  asked: PageAsked,
): Promise<Page<CommunicationThreadId> & { total: number }> {
  const matching = [
    scoped(communications, workspaceId),
    filter.awaiting ? waits('communications') : isLast('communications'),
    someMessage(filter, timezone),
  ] as const
  const [counted] = await q
    .select({ total: sql<number>`count(*)::int` })
    .from(communications)
    .where(within(...matching))
  const total = counted!.total
  const picked = {
    threadId: communications.threadId,
    id: communications.id,
    at: communications.occurredAt,
  }
  if (filter.awaiting) {
    const rows = await q
      .select(picked)
      .from(communications)
      .where(within(...matching))
      .orderBy(asc(communications.followUpOn), asc(communications.occurredAt), asc(picked.id))
    return {
      rows: rows.map((r) => r.threadId),
      page: { limit: asked.limit, nextCursor: null },
      total,
    }
  }
  const span = keyedSpan(asked, { at: communications.occurredAt, id: communications.id })
  const rows = await q
    .select(picked)
    .from(communications)
    .where(within(...matching, span.after))
    .orderBy(desc(communications.occurredAt), desc(communications.id))
    .limit(span.limit)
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

/** Whether the party row is the one the list is filtered by. */
const isRef = (ref: PartyRef, p: StoredParty): boolean =>
  ref.type === p.type &&
  (ref.type === 'address'
    ? ref.address.toLowerCase() === p.address!.toLowerCase()
    : ref.id === p.id)

/** Where one party stood the last time they were on these messages, oldest first. */
function standingIn(ref: PartyRef, messages: readonly CommunicationRow[]): ThreadRow['partyRole'] {
  const roles = messages.flatMap((m) => m.parties.filter((p) => isRef(ref, p)).map((p) => p.role))
  if (roles.length === 0) return null
  return { role: roles.at(-1)!, bccOnly: roles.every((r) => r === 'bcc') }
}

/** A thread as its row; `messages` are all of it, oldest first. */
export function threadRow(
  messages: readonly CommunicationRow[],
  customTitle: string | null,
  say: { name: Namer; now: Date; timezone: string; party?: PartyRef | undefined },
): ThreadRow {
  const first = messages[0]!
  const last = messages.at(-1)!
  const other = otherPartyOf(last.direction, say.name(last.parties))
  return {
    id: last.threadId,
    title: customTitle ?? first.subject,
    customTitle,
    titleChannel: first.channel,
    lastMessageId: last.id,
    lastAt: last.occurredAt.toISOString(),
    direction: last.direction,
    channel: last.channel,
    projectId: last.projectId,
    projectName: last.projectName,
    otherParty: other,
    messageCount: messages.length,
    awaiting:
      last.direction === 'sent' && last.awaitingReply
        ? {
            messageId: last.id,
            followUpOn: last.followUpOn,
            ...waitingOn(last, say.now, say.timezone),
          }
        : null,
    yourTurn: last.direction === 'received',
    partyRole: say.party ? standingIn(say.party, messages) : null,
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
