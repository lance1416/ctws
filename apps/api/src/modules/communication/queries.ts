import {
  type Channel,
  CHANNELS,
  type CommunicationId,
  type CommunicationThreadId,
  idFrom,
  IN_TOUCH_DAYS,
  PARTY_ROLES,
  type PartyRef,
  type PartyRole,
  projectId,
  type WorkspaceId,
  YOUR_TURN_DAYS,
} from '@ctws/contracts'
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lt,
  lte,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import { localDay } from '../../platform/db/time'
import { groupBy } from '../../platform/values'
import { afterCursor, type TimelineSpan } from '../../shell/events'
import { projectScope } from '../../shell/projects'
import {
  dueOn,
  heardIn,
  isLast,
  owed,
  rowCameIn,
  rowWentOut,
  type Said,
  saidBy,
  waits,
} from './last'
import { type Communication, communicationParties, communications } from './tables'

/** A party as it is stored. A person or organisation has an id; an address has none. */
export type StoredParty = {
  type: 'person' | 'organisation' | 'address'
  id: string | null
  address: string | null
  label: string | null
  role: PartyRole | null
}

export type CommunicationRow = Communication & {
  /** In the order they were recorded. */
  parties: StoredParty[]
  projectName: string | null
  /** For a sent one, when something first came back in its thread. */
  answeredAt: Date | null
  /** What it says of whose turn it is, only while it is the last of its thread. */
  said: Said
}

/** Attaches the parties, the project's name and the answer to a page of rows, one query each. */
async function hydrate(
  q: Queryable,
  workspaceId: WorkspaceId,
  rows: Communication[],
): Promise<CommunicationRow[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const parties = await q
    .select()
    .from(communicationParties)
    .where(inArray(communicationParties.communicationId, ids))
    .orderBy(asc(communicationParties.position))
  const partiesOf = groupBy(
    parties,
    (p) => p.communicationId,
    (p): StoredParty => ({
      type: p.partyType,
      id: p.partyId,
      address: p.address,
      label: p.label,
      role: p.role,
    }),
  )
  const projectIds = [...new Set(rows.flatMap((r) => (r.projectId ? [r.projectId] : [])))]
  const names = new Map<string, string>()
  if (projectIds.length > 0) {
    const result = await q.execute(sql`
      select p.id, p.name from projects p
      where ${projectScope(workspaceId, 'p')} and p.id in (${sql.join(
        projectIds.map((id) => sql`${id}`),
        sql`, `,
      )})
    `)
    for (const r of rowsOf(result, z.object({ id: z.string(), name: z.string() }))) {
      names.set(r.id, r.name)
    }
  }
  const answered = await answersTo(q, workspaceId, rows)
  const standing = await stillSaid(q, workspaceId, rows)
  return rows.map((r) => ({
    ...r,
    parties: partiesOf.get(r.id) ?? [],
    projectName: r.projectId ? (names.get(r.projectId) ?? null) : null,
    answeredAt: answered.get(r.id) ?? null,
    said: standing.has(r.id) ? saidBy(r) : { turn: null, on: null },
  }))
}

/** Those of these messages that say whose turn it is, and are still the last of their threads. */
export async function stillSaid(
  q: Queryable,
  workspaceId: WorkspaceId,
  rows: readonly Communication[],
): Promise<Set<string>> {
  const asking = rows.filter((r) => saidBy(r).turn !== null).map((r) => r.id)
  if (asking.length === 0) return new Set()
  const found = await q
    .select({ id: communications.id })
    .from(communications)
    .where(
      within(
        scoped(communications, workspaceId),
        inArray(communications.id, asking),
        isLast('communications'),
      ),
    )
  return new Set(found.map((r) => r.id))
}

/** When the first received message after each sent one, in its thread, came. */
async function answersTo(
  q: Queryable,
  workspaceId: WorkspaceId,
  rows: readonly Communication[],
): Promise<Map<string, Date>> {
  const sent = rows.filter((r) => r.direction === 'sent').map((r) => r.id)
  if (sent.length === 0) return new Map()
  // Looked up thread by thread: a join would be free to read every message.
  const result = await q.execute(sql`
    select c.id::text as id, (
      select r.occurred_at from communications r
      where r.thread_id = c.thread_id and r.direction = 'received'
        and (r.occurred_at, r.id) > (c.occurred_at, c.id)
      order by r.occurred_at, r.id
      limit 1) as at
    from communications c
    where ${scoped(communications, workspaceId, 'c')}
      and c.id in (${sql.join(
        sent.map((id) => sql`${id}`),
        sql`, `,
      )})`)
  return new Map(
    rowsOf(result, z.object({ id: z.string(), at: z.coerce.date().nullable() })).flatMap((r) =>
      r.at ? [[r.id, r.at] as const] : [],
    ),
  )
}

/** The party row `p` is the one named. */
export const isParty = (ref: PartyRef): SQL =>
  ref.type === 'address'
    ? sql`p.party_type = 'address' and lower(p.address) = lower(${ref.address})`
    : sql`p.party_type = ${ref.type} and p.party_id = ${ref.id}`

/** What a thread's row says of the thread as a whole. */
export type ThreadFacts = {
  count: number
  firstSubject: string | null
  firstChannel: Channel
  lastId: CommunicationId
}

export async function threadFacts(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly CommunicationThreadId[],
): Promise<Map<CommunicationThreadId, ThreadFacts>> {
  if (ids.length === 0) return new Map()
  const byDate = sql`${communications.occurredAt}, ${communications.id}`
  const rows = await q
    .select({
      threadId: communications.threadId,
      count: sql<number>`count(*)::int`,
      firstSubject: sql<
        string | null
      >`(array_agg(${communications.subject} order by ${byDate}))[1]`,
      firstChannel: sql<Channel>`(array_agg(${communications.channel} order by ${byDate}))[1]`,
      lastId: sql<CommunicationId>`(array_agg(${communications.id}
        order by ${communications.occurredAt} desc, ${communications.id} desc))[1]`,
    })
    .from(communications)
    .where(within(scoped(communications, workspaceId), inArray(communications.threadId, [...ids])))
    .groupBy(communications.threadId)
  return new Map(rows.map(({ threadId, ...facts }) => [threadId, facts]))
}

export type ThreadSummary = ThreadFacts & {
  last: CommunicationRow
  /** Where the party asked about stood, each time they were on it, oldest first. */
  roles: (PartyRole | null)[]
}

/** These threads in the order asked, each by its last message: the others are only counted. */
export async function threadSummaries(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly CommunicationThreadId[],
  party?: PartyRef,
): Promise<ThreadSummary[]> {
  if (ids.length === 0) return []
  const facts = await threadFacts(q, workspaceId, ids)
  const lasts = await q
    .select()
    .from(communications)
    .where(
      within(
        scoped(communications, workspaceId),
        inArray(
          communications.id,
          [...facts.values()].map((f) => f.lastId),
        ),
      ),
    )
  const last = new Map((await hydrate(q, workspaceId, lasts)).map((r) => [r.threadId, r]))
  const roles = party ? await rolesIn(q, workspaceId, ids, party) : undefined
  return ids.map((id) => ({ ...facts.get(id)!, last: last.get(id)!, roles: roles?.get(id) ?? [] }))
}

async function rolesIn(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly CommunicationThreadId[],
  party: PartyRef,
): Promise<Map<string, (PartyRole | null)[]>> {
  const result = await q.execute(sql`
    select m.thread_id::text as "threadId", p.role
    from communications m
    join communication_parties p on p.communication_id = m.id
    where ${scoped(communications, workspaceId, 'm')}
      and m.thread_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and ${isParty(party)}
    order by m.occurred_at, m.id`)
  return groupBy(
    rowsOf(result, z.object({ threadId: z.string(), role: z.enum(PARTY_ROLES).nullable() })),
    (r) => r.threadId,
    (r) => r.role,
  )
}

export async function getCommunication(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: CommunicationId,
): Promise<CommunicationRow> {
  const [row] = await q
    .select()
    .from(communications)
    .where(within(scoped(communications, workspaceId), eq(communications.id, id)))
  if (!row) throw new NotFound('Communication')
  return (await hydrate(q, workspaceId, [row]))[0]!
}

/** These messages, in any order. */
export async function communicationsOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly string[],
): Promise<CommunicationRow[]> {
  const rows = await q
    .select()
    .from(communications)
    .where(
      within(
        scoped(communications, workspaceId),
        inArray(communications.id, [...ids] as CommunicationId[]),
      ),
    )
  return hydrate(q, workspaceId, rows)
}

export async function lockCommunication(
  tx: Tx,
  workspaceId: WorkspaceId,
  id: CommunicationId,
): Promise<Communication> {
  const [row] = await tx
    .select()
    .from(communications)
    .where(within(scoped(communications, workspaceId), eq(communications.id, id)))
    .for('update')
  if (!row) throw new NotFound('Communication')
  return row
}

/** Every message of these threads, oldest first. */
export async function messagesOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  threadIds: readonly CommunicationThreadId[],
): Promise<Map<CommunicationThreadId, CommunicationRow[]>> {
  if (threadIds.length === 0) return new Map()
  const rows = await q
    .select()
    .from(communications)
    .where(
      within(scoped(communications, workspaceId), inArray(communications.threadId, [...threadIds])),
    )
    .orderBy(asc(communications.occurredAt), asc(communications.id))
  return groupBy(
    await hydrate(q, workspaceId, rows),
    (r) => r.threadId,
    (r) => r,
  )
}

/**
 * The messages that threads wait on, soonest first; given a day, those due by it, and what I am
 * to answer by then too.
 */
export async function listAwaiting(
  q: Queryable,
  workspaceId: WorkspaceId,
  by?: string,
): Promise<CommunicationRow[]> {
  const rows = await q
    .select()
    .from(communications)
    .where(
      within(
        scoped(communications, workspaceId),
        by === undefined
          ? waits('communications')
          : and(owed('communications'), lte(dueOn('communications'), by)),
      ),
    )
    .orderBy(asc(dueOn('communications')), asc(communications.occurredAt), asc(communications.id))
  return hydrate(q, workspaceId, rows)
}

/** The messages that happened in a window, newest first. */
export async function listBetween(
  q: Queryable,
  workspaceId: WorkspaceId,
  window: { from: Date; to: Date },
): Promise<CommunicationRow[]> {
  const rows = await q
    .select()
    .from(communications)
    .where(
      within(
        scoped(communications, workspaceId),
        gte(communications.occurredAt, window.from),
        lt(communications.occurredAt, window.to),
      ),
    )
    .orderBy(desc(communications.occurredAt), desc(communications.id))
  return hydrate(q, workspaceId, rows)
}

/** The instant from which an exchange counts as being in touch: the start of the 30th day back. */
const inTouchSince = (now: Date, timezone: string): SQL =>
  sql`(${localDay(now, timezone)} - ${IN_TOUCH_DAYS}::int)::timestamp at time zone ${timezone}`

/** Whether the row `t` is a message that makes it my turn today, as `isMyTurn` has it. */
const isMine = (now: Date, timezone: string): SQL => sql`(not t.waits
  and (t.turn = 'me' or (t.turn is null and ${rowCameIn('t')}
    and (t.occurred_at at time zone ${timezone})::date
      >= ${localDay(now, timezone)} - ${YOUR_TURN_DAYS}::int))
  and ${isLast('t')})`

/** What makes it my turn with an organisation: the soonest to answer or call back, or null. */
const myTurn = z.object({ channel: z.enum(CHANNELS), on: z.string().nullable() }).nullable()

/** A sent message that did not say it is nobody's turn after it, or mine: silence is no answer to it. */
const ASKS = sql`(t.turn is null or t.turn = 'them')`

const inTouchRow = z.object({
  organisationId: z.string(),
  peopleCount: z.number(),
  lastId: z.string(),
  lastDirection: z.enum(['sent', 'received']),
  lastAt: z.string(),
  lastSubject: z.string().nullable(),
  followUpOn: z.string().nullable(),
  /** Days since the last sent with no reply, when nothing is waiting by a date. */
  unansweredDays: z.number().nullable(),
  myTurn,
})
export type InTouchRow = z.output<typeof inTouchRow>

/**
 * Organisations with an exchange in the last 30 days, latest first: the last exchange
 * with each (through the organisation itself or a person who holds a role there), how many of
 * its people were involved, and what is pending with it. One row per organisation however many
 * exchanges there were. Someone only in Bcc was not in touch.
 */
export async function organisationsInTouch(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  now: Date,
): Promise<InTouchRow[]> {
  const today = localDay(now, timezone)
  const result = await q.execute(sql`
    with touched as (
      -- Every exchange, with the organisation it reaches: named directly, or through a person
      -- who currently holds a role there.
      select c.id, c.thread_id, c.direction, c.occurred_at, c.subject, c.turn, c.channel, ${dueOn('c')} as follow_up_on,
             ${waits('c')} as waits, o.organisation_id,
             case when cp.party_type = 'person' then cp.party_id end as person_id
      from communications c
      -- Looked up message by message ("offset 0" keeps it so): joined, the planner reads every party.
      join lateral (
        select cp.party_type, cp.party_id from communication_parties cp
        where cp.communication_id = c.id and cp.role is distinct from 'bcc'
        offset 0
      ) cp on true
      join lateral (
        select cp.party_id as organisation_id where cp.party_type = 'organisation'
        union
        select r.organisation_id from person_roles r
        where cp.party_type = 'person' and r.person_id = cp.party_id and r.to_month is null
      ) o on true
      where ${scoped(communications, workspaceId, 'c')}
        and c.occurred_at >= ${inTouchSince(now, timezone)}
    ),
    last as (
      select distinct on (organisation_id) organisation_id, id, direction, occurred_at, subject
      from touched order by organisation_id, occurred_at desc, id desc
    ),
    mine as (
      select distinct on (t.organisation_id) t.organisation_id, t.channel, t.follow_up_on
      from touched t where ${isMine(now, timezone)}
      order by t.organisation_id, t.follow_up_on nulls last, t.occurred_at desc
    )
    select
      l.organisation_id as "organisationId",
      (select count(distinct person_id)::int from touched t where t.organisation_id = l.organisation_id and t.person_id is not null) as "peopleCount",
      l.id as "lastId",
      l.direction as "lastDirection",
      to_char(l.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "lastAt",
      l.subject as "lastSubject",
      (select min(t.follow_up_on)::text from touched t
        where t.organisation_id = l.organisation_id and t.waits) as "followUpOn",
      (select (${today} - min((t.occurred_at at time zone ${timezone})::date))::int from touched t
        where t.organisation_id = l.organisation_id and ${rowWentOut('t')} and not t.waits
          and ${ASKS}
          and not exists (
            select 1 from communications a
            where a.thread_id = t.thread_id and ${heardIn('a')}
              and (a.occurred_at, a.id) > (t.occurred_at, t.id)
          )
          and not exists (
            select 1 from touched r
            where r.organisation_id = t.organisation_id and ${heardIn('r')}
              and r.occurred_at > t.occurred_at
          )) as "unansweredDays",
      case when m.organisation_id is not null then
        json_build_object('channel', m.channel, 'on', m.follow_up_on::text) end as "myTurn"
    from last l
    left join mine m on m.organisation_id = l.organisation_id
    order by l.occurred_at desc, l.id desc
  `)
  return rowsOf(result, inTouchRow)
}

/** When the role `r` begins and ends on the account's calendar: its months count whole. */
export const since = (timezone: string): SQL =>
  sql`r.from_month::timestamp at time zone ${timezone}`
export const until = (timezone: string): SQL =>
  sql`(r.to_month + interval '1 month') at time zone ${timezone}`

/** `at` falls in a role that lasts from `from` to `to`; no month, no bound. */
export const heldIn = (at: SQLWrapper, from: SQL, to: SQL): SQL =>
  sql`(${from} is null or ${at} >= ${from}) and (${to} is null or ${at} < ${to})`

const pendingRow = z.object({
  organisationId: z.string(),
  /** The earliest day to follow up of a message with it that waits. */
  followUpOn: z.string().nullable(),
  /** Days since a send of the last 30 that nothing from it or in its thread came after. */
  unansweredDays: z.number().nullable(),
  myTurn,
})

/**
 * What waits with each organisation there was a message with: of those its timeline has
 * (`communicationsWith`), without the ones where it or its people were only in Bcc. Its people are
 * who worked there then, so an old exchange does not follow someone to where they are now.
 */
export async function pendingWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  now: Date,
): Promise<z.output<typeof pendingRow>[]> {
  const result = await q.execute(sql`
    -- Each role's months are placed once, not once for each message.
    with held as materialized (
      select r.person_id, r.organisation_id, ${since(timezone)} as since, ${until(timezone)} as until
      from person_roles r where r.workspace_id = ${workspaceId}
    ),
    met as (
      select cp.party_id as organisation_id, c.id, c.thread_id, c.direction, c.occurred_at,
             c.turn, c.channel, ${dueOn('c')} as follow_up_on, ${waits('c')} as waits
      from communication_parties cp
      join communications c on c.id = cp.communication_id
      where cp.party_type = 'organisation' and cp.role is distinct from 'bcc'
        and ${scoped(communications, workspaceId, 'c')}
      union all
      select r.organisation_id, c.id, c.thread_id, c.direction, c.occurred_at,
             c.turn, c.channel, ${dueOn('c')} as follow_up_on, ${waits('c')} as waits
      from held r
      join communication_parties cp on cp.party_type = 'person' and cp.party_id = r.person_id
      join communications c on c.id = cp.communication_id
      where cp.role is distinct from 'bcc'
        and ${scoped(communications, workspaceId, 'c')}
        and ${heldIn(sql`c.occurred_at`, sql`r.since`, sql`r.until`)}
      union all
      select x.organisation_id, c.id, c.thread_id, c.direction, c.occurred_at,
             c.turn, c.channel, ${dueOn('c')} as follow_up_on, ${waits('c')} as waits
      from (
        select to_id as organisation_id, from_id as id from relations
        where workspace_id = ${workspaceId}
          and from_type = 'communication' and to_type = 'organisation'
        union
        select from_id, to_id from relations
        where workspace_id = ${workspaceId}
          and to_type = 'communication' and from_type = 'organisation'
      ) x
      join communications c on c.id = x.id
      where ${scoped(communications, workspaceId, 'c')}
    ),
    mine as (
      select distinct on (t.organisation_id) t.organisation_id, t.channel, t.follow_up_on
      from met t where ${isMine(now, timezone)}
      order by t.organisation_id, t.follow_up_on nulls last, t.occurred_at desc
    ),
    pending as (
      select organisation_id, min(follow_up_on) filter (where waits)::text as follow_up_on,
             max(occurred_at) filter (where ${heardIn('met')}) as heard
      from met group by organisation_id
    ),
    unanswered as (
      select t.organisation_id,
             (${localDay(now, timezone)} - min((t.occurred_at at time zone ${timezone})::date))::int as days
      from met t join pending p on p.organisation_id = t.organisation_id
      where ${rowWentOut('t')} and not t.waits and ${ASKS} and t.occurred_at >= ${inTouchSince(now, timezone)}
        and (p.heard is null or t.occurred_at >= p.heard)
        and not exists (
          select 1 from communications a
          where a.thread_id = t.thread_id and ${heardIn('a')}
            and (a.occurred_at, a.id) > (t.occurred_at, t.id)
        )
      group by t.organisation_id
    )
    select p.organisation_id as "organisationId",
      p.follow_up_on as "followUpOn", u.days as "unansweredDays",
      case when m.organisation_id is not null then
        json_build_object('channel', m.channel, 'on', m.follow_up_on::text) end as "myTurn"
    from pending p
    left join unanswered u on u.organisation_id = p.organisation_id
    -- Joined, not asked for each row: guessed dear, the query is compiled for longer than it runs.
    left join mine m on m.organisation_id = p.organisation_id
  `)
  return rowsOf(result, pendingRow)
}

type Party = { type: 'person' | 'organisation' | 'project'; id: string }

/**
 * The ids of the communications on a timeline. An organisation's are those naming it, and those
 * naming someone who held a role there that month.
 */
export function communicationIdsWith(workspaceId: WorkspaceId, party: Party, timezone: string) {
  if (party.type === 'project') {
    return sql`
      select c.id from communications c
      where c.workspace_id = ${workspaceId} and c.project_id = ${party.id}`
  }
  const ofParty = sql`
    select cp.communication_id from communication_parties cp
    where cp.party_type = ${party.type} and cp.party_id = ${party.id}`
  if (party.type === 'person') return ofParty
  return sql`${ofParty}
    union all
    select cp.communication_id from person_roles r
    join communication_parties cp on cp.party_type = 'person' and cp.party_id = r.person_id
    join communications m on m.id = cp.communication_id
    where r.organisation_id = ${party.id}
      and ${heldIn(sql`m.occurred_at`, since(timezone), until(timezone))}`
}

/** The communications on a timeline, newest first. */
export async function communicationsWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  party: Party,
  span: TimelineSpan,
): Promise<CommunicationRow[]> {
  const upTo = afterCursor(span, 'message', {
    at: communications.occurredAt,
    id: communications.id,
  })
  // Found from the party's side, and found first (`array`): asked message by message, one that
  // is in none reads them all, and one with many asks the same of each.
  const named =
    party.type === 'project'
      ? eq(communications.projectId, idFrom(projectId, party.id))
      : sql`${communications.id} = any(array(${communicationIdsWith(workspaceId, party, span.timezone)}))`
  const rows = await q
    .select()
    .from(communications)
    .where(within(scoped(communications, workspaceId), and(named, upTo)))
    .orderBy(desc(communications.occurredAt), desc(communications.id))
    .limit(span.limit)
  return hydrate(q, workspaceId, rows)
}
