import {
  type CommunicationId,
  type CommunicationThreadId,
  type PartyRef,
  type PartyRole,
  partyKey,
  type PersonId,
  type ThreadRow,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db, Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped, type Actor } from '../../platform/db/scope'
import { DomainError } from '../../platform/errors'
import type { LinkRegistry } from '../../shell/links'
import { partyNamer } from './names'
import { getCommunication, messagesOf, type CommunicationRow } from './queries'
import { communicationParties, communications } from './tables'
import { isParty, threadRow, threadTitles } from './threads'

/** A subject as it is compared: without "Re:" and "Fwd:", whatever their case. */
const subjectKey = (subject: string): string =>
  subject
    .replace(/^(\s*(re|fwd|fw)\s*[:：])+/i, '')
    .trim()
    .toLowerCase()

/** The most threads "Add to another thread" lists under each head. */
const CHOICES = 20

type Say = { now: Date; timezone: string }

/** A thread, with what it is compared and searched by. */
type Candidate = {
  id: CommunicationThreadId
  lastAt: Date
  subjects: (string | null)[]
  /** Who is on any of its messages, by `partyKey`. */
  keys: Set<string>
}

/**
 * Every thread of the workspace with its subjects and parties, newest first. Read whole: these
 * are one person's hand-logged messages.
 */
async function candidates(q: Queryable, workspaceId: WorkspaceId): Promise<Candidate[]> {
  const result = await q.execute(sql`
    select c.thread_id::text as "id",
      max(c.occurred_at) as "lastAt",
      array_agg(distinct c.subject) || array_agg(distinct t.title) as "subjects",
      array_agg(distinct case when p.party_type = 'address'
        then 'address:' || lower(p.address)
        else p.party_type || ':' || p.party_id end) filter (where p.party_type is not null) as "keys"
    from communications c
    join communication_threads t on t.id = c.thread_id
    left join communication_parties p on p.communication_id = c.id
    where ${scoped(communications, workspaceId, 'c')}
    group by c.thread_id
    order by max(c.occurred_at) desc, c.thread_id`)
  return rowsOf(
    result,
    z.object({
      id: z.string(),
      lastAt: z.coerce.date(),
      subjects: z.array(z.string().nullable()),
      keys: z.array(z.string()).nullable(),
    }),
  ).map((r) => ({
    id: r.id as CommunicationThreadId,
    lastAt: r.lastAt,
    subjects: r.subjects,
    keys: new Set(r.keys ?? []),
  }))
}

const sameSubject = (thread: Candidate, key: string): boolean =>
  key !== '' && thread.subjects.some((s) => s !== null && subjectKey(s) === key)

/** These threads as rows, in the order asked. */
async function rowsFor(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly CommunicationThreadId[],
  say: Say,
): Promise<ThreadRow[]> {
  const messages = await messagesOf(q, workspaceId, ids)
  const titles = await threadTitles(q, workspaceId, ids)
  const name = await partyNamer(registry, q, workspaceId, [...messages.values()].flat())
  return ids.map((id) => threadRow(messages.get(id)!, titles.get(id) ?? null, { ...say, name }))
}

/** The latest thread with one of these parties and this subject. */
export async function suggestThread(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  asked: { subject: string; parties: readonly PartyRef[] },
  say: Say,
): Promise<ThreadRow | null> {
  const key = subjectKey(asked.subject)
  const wanted = asked.parties.map(partyKey)
  const found = (await candidates(q, workspaceId)).find(
    (t) => wanted.some((w) => t.keys.has(w)) && sameSubject(t, key),
  )
  return found ? (await rowsFor(registry, q, workspaceId, [found.id], say))[0]! : null
}

/** An organisation that came along with a person does not make a thread theirs. */
const sharedBy = (message: CommunicationRow): string[] => {
  const person = message.parties.some((p) => p.type === 'person')
  return message.parties
    .filter((p) => !(person && p.type === 'organisation' && p.role === null))
    .map((p) => partyKey({ ...p, id: p.id! }))
}

/** Where one message could be added: threads with its parties first, then the rest. */
export async function threadChoices(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  asked: { messageId: CommunicationId; q?: string | undefined },
  say: Say,
): Promise<{ sameParty: Choice[]; others: Choice[] }> {
  const message = await getCommunication(q, workspaceId, asked.messageId)
  const theirs = sharedBy(message)
  const key = subjectKey(message.subject ?? '')
  let all = (await candidates(q, workspaceId)).filter((t) => t.id !== message.threadId)
  const text = asked.q?.toLowerCase()
  if (text) {
    const named = new Set<string>()
    for (const type of ['person', 'organisation'] as const) {
      const found = await registry.of(type).rows(q, workspaceId, { text, limit: 500 })
      for (const thing of found) named.add(`${type}:${thing.id}`)
    }
    all = all.filter(
      (t) =>
        t.subjects.some((s) => s?.toLowerCase().includes(text)) ||
        [...t.keys].some(
          (k) => named.has(k) || (k.startsWith('address:') && k.slice(8).includes(text)),
        ),
    )
  }
  const mine = all.filter((t) => theirs.some((k) => t.keys.has(k)))
  // Same subject first; the order by date holds within each.
  const sameFirst = [...mine].sort(
    (a, b) => Number(sameSubject(b, key)) - Number(sameSubject(a, key)),
  )
  const choose = async (threads: readonly Candidate[]): Promise<Choice[]> => {
    const picked = threads.slice(0, CHOICES)
    const rows = await rowsFor(
      registry,
      q,
      workspaceId,
      picked.map((t) => t.id),
      say,
    )
    return rows.map((thread, i) => ({ thread, sameSubject: sameSubject(picked[i]!, key) }))
  }
  return {
    sameParty: await choose(sameFirst),
    others: await choose(all.filter((t) => !mine.includes(t))),
  }
}

type Choice = { thread: ThreadRow; sameSubject: boolean }

/** The one person who has this address among their email channels. */
export async function addressPerson(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  address: string,
) {
  const person = registry.of('person')
  const ids = await person.byEmail!(q, workspaceId, address)
  if (ids.length !== 1) return null
  const [found] = await person.rows(q, workspaceId, { ids, limit: 1 })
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
    const person = registry.of('person')
    const found = await person.rows(tx, ctx.workspaceId, { ids: [personId], limit: 1 })
    if (found.length === 0) throw new DomainError('not-found', { detail: 'person not found' })
    await person.addEmail!(tx, ctx, personId, address)
    const result = await tx.execute(sql`
      select p.communication_id::text as "communicationId", p.position, p.role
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
      }),
    )
    for (const row of rows) {
      const id = row.communicationId as CommunicationId
      const [known] = (
        await tx.execute(sql`
          select position, role from communication_parties
          where communication_id = ${id} and party_type = 'person' and party_id = ${personId}`)
      ).rows as { position: number; role: PartyRole | null }[]
      const at = (position: number) =>
        sql`${communicationParties.communicationId} = ${id}
          and ${communicationParties.position} = ${position}`
      if (known) {
        await tx.delete(communicationParties).where(at(row.position))
        const rank = [null, 'bcc', 'cc', 'to', 'from']
        await tx
          .update(communicationParties)
          .set({
            address: sql`coalesce(${communicationParties.address}, ${address})`,
            ...(rank.indexOf(row.role) > rank.indexOf(known.role) ? { role: row.role } : {}),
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
