import {
  type CommunicationId,
  type CommunicationThreadId,
  type PartyRef,
  type PartyRole,
  type PersonId,
  type ThreadRow,
  type WorkspaceId,
} from '@ctws/contracts'
import { count, desc, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db, Queryable } from '../../platform/db/client'
import { lockMessages } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, type Reader, scoped, within } from '../../platform/db/scope'
import { likePattern, LIKE_ESCAPE } from '../../platform/db/sql'
import { DomainError } from '../../platform/errors'
import type { LinkRegistry } from '../../shell/links'
import { isLast } from './last'
import { partiesFound, partyNamer } from './names'
import { type CommunicationRow, getCommunication, isParty, threadSummaries } from './queries'
import { communicationParties, communications, communicationThreads, subjectKey } from './tables'
import { threadRow, threadTitles } from './threads'

/** The most threads "Add to another thread" lists under each head. */
const CHOICES = 20

/** How many of the newest messages are looked through for the other threads, unsearched. */
const RECENT = 200

type Say = { now: Date; timezone: string }

/*
 * A suggestion is asked for while a message is typed. So the threads are found from the parties
 * and from the subject, by their indexes, and only then read: never all of them.
 */

async function threadIds(q: Queryable, query: SQL): Promise<CommunicationThreadId[]> {
  const found = await q.execute(query)
  return rowsOf(found, z.object({ id: z.string() })).map((r) => r.id as CommunicationThreadId)
}

/** The threads with one of these parties on a message. */
async function withParties(
  q: Queryable,
  workspaceId: WorkspaceId,
  parties: readonly PartyRef[],
): Promise<CommunicationThreadId[]> {
  if (parties.length === 0) return []
  const any = sql.join(
    parties.map((ref) => sql`(${isParty(ref)})`),
    sql` or `,
  )
  return threadIds(
    q,
    sql`
      select distinct m.thread_id::text as id
      from communication_parties p
      join communications m on m.id = p.communication_id
      where ${scoped(communications, workspaceId, 'm')} and (${any})`,
  )
}

/** The threads with this subject on a message, or given it as their name. */
async function withSubject(
  q: Queryable,
  workspaceId: WorkspaceId,
  subject: string,
): Promise<CommunicationThreadId[]> {
  const key = subjectKey(sql`${subject}::text`)
  return threadIds(
    q,
    sql`
      select thread_id::text as id from communications
      where ${scoped(communications, workspaceId)}
        and ${subjectKey(communications.subject)} = ${key} and ${key} <> ''
      union
      select id::text from communication_threads
      where ${scoped(communicationThreads, workspaceId)}
        and ${subjectKey(communicationThreads.title)} = ${key} and ${key} <> ''`,
  )
}

/** Of the threads that meet `where`, the ids of those with the latest last message. */
async function latest(
  q: Queryable,
  workspaceId: WorkspaceId,
  limit: number,
  ...where: (SQL | undefined)[]
): Promise<CommunicationThreadId[]> {
  if (limit <= 0) return []
  const rows = await q
    .select({ id: communications.threadId })
    .from(communications)
    .where(within(scoped(communications, workspaceId), isLast('communications'), ...where))
    .orderBy(desc(communications.occurredAt), desc(communications.id))
    .limit(limit)
  return rows.map((r) => r.id)
}

/**
 * The other threads, newest first, as far as the newest messages reach: the date index gives
 * those without reading the rest. An older thread is found by searching.
 */
async function recent(
  q: Queryable,
  workspaceId: WorkspaceId,
  except: readonly CommunicationThreadId[],
): Promise<CommunicationThreadId[]> {
  const skipped = sql.join(
    except.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  return threadIds(
    q,
    sql`
      select thread_id::text as id from (
        select thread_id, occurred_at from communications
        where ${scoped(communications, workspaceId)} and thread_id not in (${skipped})
        order by occurred_at desc
        limit ${RECENT}
      ) newest
      group by thread_id
      order by max(occurred_at) desc, thread_id
      limit ${CHOICES}`,
  )
}

/**
 * The listed row's thread has this text in a subject, its name or an address, or a person or
 * organisation on it that the text finds.
 */
async function mentions(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  text: string,
): Promise<SQL> {
  const found = await partiesFound(registry, q, reader, text, 500)
  const named = [...found.person, ...found.organisation]
  const pattern = likePattern(text)
  const like = (column: SQL) => sql`${column} ilike ${pattern} escape ${LIKE_ESCAPE}`
  const byName =
    named.length === 0
      ? sql``
      : sql`or p.party_id in (${sql.join(
          named.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
  return sql`exists (
    select 1 from communications m
    join communication_threads t on t.id = m.thread_id
    left join communication_parties p on p.communication_id = m.id
    where m.thread_id = ${communications.threadId}
      and (${like(sql`m.subject`)} or ${like(sql`t.title`)} or ${like(sql`p.address`)} ${byName}))`
}

/** These threads as rows, in the order asked. */
async function rowsFor(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  ids: readonly CommunicationThreadId[],
  say: Say,
): Promise<ThreadRow[]> {
  const { workspaceId } = reader
  const summaries = await threadSummaries(q, workspaceId, ids)
  const titles = await threadTitles(q, workspaceId, ids)
  const name = await partyNamer(
    registry,
    q,
    reader,
    summaries.map((t) => t.last),
  )
  return summaries.map((t) => threadRow(t, titles.get(t.last.threadId) ?? null, { ...say, name }))
}

/** The latest thread with one of these parties and this subject. */
export async function suggestThread(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  asked: { subject: string; parties: readonly PartyRef[] },
  say: Say,
): Promise<ThreadRow | null> {
  const { workspaceId } = reader
  const same = await withSubject(q, workspaceId, asked.subject)
  if (same.length === 0) return null
  const theirs = new Set(await withParties(q, workspaceId, asked.parties))
  const found = await latest(
    q,
    workspaceId,
    1,
    inArray(
      communications.threadId,
      same.filter((id) => theirs.has(id)),
    ),
  )
  return (await rowsFor(registry, q, reader, found, say))[0] ?? null
}

/** An organisation that came along with a person does not make a thread theirs. */
const sharedBy = (message: CommunicationRow): PartyRef[] => {
  const person = message.parties.some((p) => p.type === 'person')
  return message.parties
    .filter((p) => !(person && p.type === 'organisation' && p.role === null))
    .map((p) =>
      p.type === 'address' ? { type: 'address', address: p.address! } : { type: p.type, id: p.id! },
    )
}

/**
 * How many threads fit and are not among these. Counted only for a search, which reads them all
 * anyway; unsearched, null says there are some.
 */
async function unlisted(
  q: Queryable,
  workspaceId: WorkspaceId,
  listed: readonly CommunicationThreadId[],
  found: SQL | undefined,
): Promise<number | null> {
  const others = within(
    scoped(communications, workspaceId),
    notInArray(communications.threadId, [...listed]),
    found && isLast('communications'),
    found,
  )
  if (found) {
    const [row] = await q.select({ n: count() }).from(communications).where(others)
    return row?.n ?? 0
  }
  const some = await q.select({ id: communications.id }).from(communications).where(others).limit(1)
  return some.length > 0 ? null : 0
}

/** Where one message could be added: threads with its parties first, then the rest. */
export async function threadChoices(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  asked: { messageId: CommunicationId; q?: string | undefined },
  say: Say,
): Promise<{ sameParty: Choice[]; others: Choice[]; more: number | null }> {
  const { workspaceId } = reader
  const message = await getCommunication(q, workspaceId, asked.messageId)
  const same = new Set(await withSubject(q, workspaceId, message.subject ?? ''))
  const mine = (await withParties(q, workspaceId, sharedBy(message))).filter(
    (id) => id !== message.threadId,
  )
  const found = asked.q ? await mentions(registry, q, reader, asked.q) : undefined
  const among = (ids: CommunicationThreadId[]) => inArray(communications.threadId, ids)

  // Same subject first; the order by date holds within each.
  const first = await latest(
    q,
    workspaceId,
    CHOICES,
    among(mine.filter((id) => same.has(id))),
    found,
  )
  const then = await latest(
    q,
    workspaceId,
    CHOICES - first.length,
    among(mine.filter((id) => !same.has(id))),
    found,
  )
  const apart = [message.threadId, ...mine]
  const rest = found
    ? await latest(q, workspaceId, CHOICES, notInArray(communications.threadId, apart), found)
    : await recent(q, workspaceId, apart)

  const choose = async (ids: CommunicationThreadId[]): Promise<Choice[]> =>
    (await rowsFor(registry, q, reader, ids, say)).map((thread) => ({
      thread,
      sameSubject: same.has(thread.id),
    }))
  const listed = [...first, ...then, ...rest]
  return {
    sameParty: await choose([...first, ...then]),
    others: await choose(rest),
    more: await unlisted(q, workspaceId, [message.threadId, ...listed], found),
  }
}

type Choice = { thread: ThreadRow; sameSubject: boolean }

/** The one person who has this address among their email channels. */
export async function addressPerson(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  address: string,
) {
  const { workspaceId } = reader
  const person = registry.of('person')
  const ids = await person.byEmail!(q, workspaceId, address)
  if (ids.length !== 1) return null
  const [found] = await person.rows(q, reader, { ids, limit: 1 })
  if (found?.type !== 'person') return null
  const { id, title, initials, avatarId, org } = found
  return { id: id as PersonId, name: title, initials, avatarId, org }
}

/**
 * Turns every record with this address into this person, who keeps the address on each and, if
 * they had it not, among their email channels. Where a message names them already, the two
 * become one and the stronger role stays.
 */
export async function assignAddress(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  address: string,
  personId: PersonId,
): Promise<number> {
  return db.transaction(async (tx) => {
    await lockMessages(tx, ctx.workspaceId)
    const person = registry.of('person')
    const found = await person.rows(tx, ctx, { ids: [personId], limit: 1 })
    if (found.length === 0) throw new DomainError('not-found', { detail: 'person not found' })
    await person.addEmail!(tx, ctx, personId, address)
    const result = await tx.execute(sql`
      select p.communication_id::text as "communicationId", p.position, p.role,
        p.kept_role as "keptRole"
      from communication_parties p
      join communications c on c.id = p.communication_id
      where ${scoped(communications, ctx.workspaceId, 'c')}
        and ${isParty({ type: 'address', address })}
      for update of p`)
    const rows = rowsOf(
      result,
      z.object({
        communicationId: z.string(),
        position: z.number(),
        role: z.enum(['from', 'to', 'cc', 'bcc']).nullable(),
        keptRole: z.enum(['from', 'to', 'cc', 'bcc']).nullable(),
      }),
    )
    for (const row of rows) {
      const id = row.communicationId as CommunicationId
      const [known] = (
        await tx.execute(sql`
          select position, role, kept_role as "keptRole" from communication_parties
          where communication_id = ${id} and party_type = 'person' and party_id = ${personId}`)
      ).rows as { position: number; role: PartyRole | null; keptRole: PartyRole | null }[]
      const at = (position: number) =>
        sql`${communicationParties.communicationId} = ${id}
          and ${communicationParties.position} = ${position}`
      if (known) {
        await tx.delete(communicationParties).where(at(row.position))
        const rank = [null, 'bcc', 'cc', 'to', 'from']
        const stronger = (a: PartyRole | null, b: PartyRole | null) =>
          rank.indexOf(a) > rank.indexOf(b)
        await tx
          .update(communicationParties)
          .set({
            address: sql`coalesce(${communicationParties.address}, ${address})`,
            ...(stronger(row.role, known.role) && { role: row.role }),
            ...(stronger(row.keptRole, known.keptRole) && { keptRole: row.keptRole }),
          })
          .where(at(known.position))
      } else {
        await tx
          .update(communicationParties)
          .set({ partyType: 'person', partyId: personId, label: null })
          .where(at(row.position))
      }
      await tx.update(communications).set({ updatedAt: ctx.now }).where(eq(communications.id, id))
    }
    return new Set(rows.map((r) => r.communicationId)).size
  })
}
