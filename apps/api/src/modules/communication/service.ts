import {
  type CommunicationId,
  communicationId,
  type CommunicationThreadId,
  communicationThreadId,
  type CreateCommunicationBody,
  type Channel,
  type Direction,
  type PartyRole,
  type Party,
  partyKey,
  partyProblem,
  type ReplyBody,
  replyParties,
  type Turn,
  turnFits,
  type UpdateCommunicationBody,
  type DeletedResponse,
} from '@ctws/contracts'
import { messageName, turnDay } from '@ctws/core'
import { asc, desc, eq, ne, sql } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { lockDeletions, lockMessages } from '../../platform/db/locks'
import { DomainError } from '../../platform/errors'
import { replaceRows } from '../../platform/db/replace'
import { within, scoped, type Actor } from '../../platform/db/scope'
import { eventLog } from '../../shell/events'
import { madeBefore } from '../../shell/made'
import { bury, handOverNoting, leaveMessages, namesOfDeleted } from '../../shell/tombstones'
import type { LinkRegistry } from '../../shell/links'
import { assertProjectsVisible, projectPresent } from '../../shell/projects'
import { syncMentions } from '../../shell/relations'
import { partyNamer } from './names'
import { getCommunication, lockCommunication, stillSaid, type CommunicationRow } from './queries'
import { cameIn, type Said, saidBy, storing, wentOut } from './last'
import {
  type Communication,
  communicationParties,
  communications,
  communicationThreads,
} from './tables'
import { lockThread } from './threads'

const subject = (id: CommunicationId) => ({ type: 'communication' as const, id })

/** Every party of the message has since been deleted: there is nobody to answer. */
class NoOneLeft extends DomainError {
  constructor() {
    super('conflict', { detail: 'no one is left on this message to reply' })
  }
}

/**
 * Every party that is a person or organisation is one this workspace can see; on a message already
 * written, one it could see before it was deleted will do.
 */
async function assertPartiesVisible(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  parties: readonly Party[],
  { written = false }: { written?: boolean } = {},
): Promise<void> {
  for (const type of ['person', 'organisation'] as const) {
    const ids = [...new Set(parties.flatMap((p) => (p.type === type ? [p.id] : [])))]
    if (ids.length === 0) continue
    const rows = await registry.of(type).rows(tx, ctx.workspaceId, { ids, limit: ids.length })
    const seen = new Set(rows.map((r) => r.id))
    const left = ids.filter((id) => !seen.has(id))
    const deleted = written ? await namesOfDeleted(tx, ctx.workspaceId, type, left) : new Map()
    if (deleted.size !== left.length)
      throw new DomainError('not-found', { detail: `${type} not found` })
  }
}

/** Those of a message a new one can be to or from: not the ones deleted since. */
async function stillHere(tx: Tx, ctx: Actor, parties: readonly Party[]): Promise<Party[]> {
  const deleted = new Set<string>()
  for (const type of ['person', 'organisation'] as const) {
    const ids = parties.flatMap((p) => (p.type === type ? [p.id] : []))
    for (const id of (await namesOfDeleted(tx, ctx.workspaceId, type, ids)).keys()) deleted.add(id)
  }
  return parties.filter((p) => p.type === 'address' || !deleted.has(p.id))
}

/** Each party once, the first time it is named. */
function once(parties: readonly Party[]): Party[] {
  const seen = new Set<string>()
  return parties.filter((p) => {
    const key = partyKey(p)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Refuses parties whose roles do not fit the message. */
function assertRoles(message: Parameters<typeof partyProblem>[0]): void {
  const problem = partyProblem(message)
  if (problem) throw new DomainError('unprocessable', { detail: problem.message })
}

type Kept = ReadonlyMap<string, PartyRole>

async function putParties(
  tx: Tx,
  id: CommunicationId,
  parties: readonly Party[],
  kept?: Kept,
): Promise<void> {
  const rows = parties.map((p, position) => ({
    communicationId: id,
    position,
    partyType: p.type,
    partyId: p.type === 'address' ? null : p.id,
    address: p.type === 'organisation' ? null : (p.address ?? null),
    label: p.type === 'address' ? (p.label ?? null) : null,
    role: p.role ?? null,
    keptRole: kept?.get(partyKey(p)) ?? null,
  }))
  await replaceRows(tx, communicationParties, eq(communicationParties.communicationId, id), rows)
}

async function partiesOf(tx: Tx, id: CommunicationId): Promise<Party[]> {
  const rows = await tx
    .select()
    .from(communicationParties)
    .where(eq(communicationParties.communicationId, id))
    .orderBy(asc(communicationParties.position))
  return rows.map((r): Party => {
    if (r.partyType === 'address')
      return { type: 'address', address: r.address!, label: r.label, role: r.role }
    if (r.partyType === 'person')
      return { type: 'person', id: r.partyId!, address: r.address, role: r.role }
    return { type: 'organisation', id: r.partyId!, role: r.role }
  })
}

/** Each one's role as an email: what it has on one, what was kept of it off one. */
async function emailRoles(tx: Tx, id: CommunicationId): Promise<Kept> {
  const rows = await tx
    .select()
    .from(communicationParties)
    .where(eq(communicationParties.communicationId, id))
  const roles = new Map<string, PartyRole>()
  for (const r of rows) {
    const role = r.role ?? r.keptRole
    const key = partyKey({ type: r.partyType, id: r.partyId ?? undefined, address: r.address })
    if (role) roles.set(key, role)
  }
  return roles
}

/**
 * Those on a message that becomes an email again, each in the place kept for them. One with none
 * is in To: a sender is never made up, the person says who it was. A related organisation keeps
 * none, and a way turned meanwhile leaves no From on a sent one and no Bcc on a received one.
 */
function asAnEmail(parties: readonly Party[], kept: Kept, direction: Direction): Party[] {
  const person = parties.some((p) => p.type === 'person')
  return parties.map((p) => {
    const was = kept.get(partyKey(p))
    if (!was && p.type === 'organisation' && person) return p
    if (direction === 'sent') return { ...p, role: !was || was === 'from' ? 'to' : was }
    return { ...p, role: was === 'bcc' ? 'cc' : (was ?? 'to') }
  })
}

async function newThread(tx: Tx, ctx: Actor): Promise<CommunicationThreadId> {
  const id = newId(communicationThreadId)
  await tx
    .insert(communicationThreads)
    .values({ id, workspaceId: ctx.workspaceId, createdAt: ctx.now, updatedAt: ctx.now })
  return id
}

const touchThread = (tx: Tx, ctx: Actor, id: CommunicationThreadId) =>
  tx.update(communicationThreads).set({ updatedAt: ctx.now }).where(eq(communicationThreads.id, id))

/** A thread its last message has left is deleted. The caller holds its lock. */
async function dropIfEmpty(tx: Tx, ctx: Actor, id: CommunicationThreadId): Promise<void> {
  const [left] = await tx
    .select({ id: communications.id })
    .from(communications)
    .where(within(scoped(communications, ctx.workspaceId), eq(communications.threadId, id)))
    .limit(1)
  if (left) await touchThread(tx, ctx, id)
  else await tx.delete(communicationThreads).where(eq(communicationThreads.id, id))
}

/** What a write says of whose turn it is; undefined when it says nothing of it. */
const turnAsked = (body: {
  turn?: Turn | null | undefined
  awaitingReply?: boolean | undefined
}): Turn | null | undefined =>
  body.turn !== undefined
    ? body.turn
    : body.awaitingReply === undefined
      ? undefined
      : body.awaitingReply
        ? 'them'
        : null

function assertTurnFits(turn: Turn | null, message: { direction: Direction; channel: Channel }) {
  if (turnFits(turn, message)) return
  const detail =
    turn === 'them'
      ? 'only a sent message waits for a reply'
      : 'only a received message is answered'
  throw new DomainError('unprocessable', { detail })
}

/** A turn with its day: the one given, or the default. */
const withDay = (
  turn: Turn | null,
  day: string | null | undefined,
  message: { channel: Channel; occurredAt: Date },
  zone: string,
): Said =>
  turn === null || turn === 'nobody'
    ? { turn, on: null }
    : { turn, on: day ?? turnDay(turn, message.channel, message.occurredAt, zone) }

/** Writes a message whose parties and project are already known to be good. */
async function insertMessage(
  tx: Tx,
  ctx: Actor,
  zone: string,
  body: CreateCommunicationBody,
): Promise<Communication> {
  const parties = once(body.parties)
  assertRoles({ ...body, parties })
  const threadId = body.threadId ?? (await newThread(tx, ctx))
  const occurredAt = body.occurredAt ? new Date(body.occurredAt) : ctx.now
  const turn = turnAsked(body) ?? null
  assertTurnFits(turn, body)
  const [row] = await tx
    .insert(communications)
    .values({
      id: body.id ?? newId(communicationId),
      workspaceId: ctx.workspaceId,
      threadId,
      direction: body.direction,
      channel: body.channel,
      occurredAt,
      meAs: body.meAs ?? null,
      subject: body.subject ?? null,
      body: body.body ?? null,
      projectId: body.projectId ?? null,
      attachments: body.attachments ?? [],
      ...storing(
        body.direction,
        withDay(turn, body.followUpOn, { channel: body.channel, occurredAt }, zone),
      ),
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .returning()
  await putParties(tx, row!.id, parties)
  if (body.threadId) await touchThread(tx, ctx, threadId)
  await eventLog(tx, ctx).append(subject(row!.id), 'created', {
    to: { direction: row!.direction, channel: row!.channel, subject: row!.subject },
  })
  if (row!.body) await syncMentions(tx, ctx, subject(row!.id), 'body', row!.body)
  return row!
}

/** The message a log with this id made already, or null. */
async function madeMessage(
  tx: Tx,
  ctx: Actor,
  id: CommunicationId | undefined,
): Promise<CommunicationRow | null> {
  const named = { type: 'communication', id, entity: 'Communication' } as const
  return (await madeBefore(tx, ctx, communications, named))
    ? getCommunication(tx, ctx.workspaceId, id!)
    : null
}

export async function createCommunication(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  zone: string,
  body: CreateCommunicationBody,
): Promise<CommunicationRow> {
  return db.transaction(async (tx) => {
    await lockMessages(tx, ctx.workspaceId)
    const made = await madeMessage(tx, ctx, body.id)
    if (made) return made
    await assertPartiesVisible(registry, tx, ctx, body.parties)
    if (body.projectId) await assertProjectsVisible(tx, ctx.workspaceId, [body.projectId])
    if (body.threadId) await lockThread(tx, ctx.workspaceId, body.threadId)
    const row = await insertMessage(tx, ctx, zone, body)
    return getCommunication(tx, ctx.workspaceId, row.id)
  })
}

/**
 * The next message of a thread, answering one of it. What is not given comes from that message:
 * the other direction, the same channel, subject and project, and the parties turned round.
 */
export async function replyTo(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  zone: string,
  id: CommunicationId,
  body: ReplyBody,
): Promise<CommunicationRow> {
  return db.transaction(async (tx) => {
    await lockMessages(tx, ctx.workspaceId)
    const made = await madeMessage(tx, ctx, body.id)
    if (made) return made
    const answered = await lockCommunication(tx, ctx.workspaceId, id)
    await lockThread(tx, ctx.workspaceId, answered.threadId)
    const direction = body.direction ?? (wentOut(answered) ? 'received' : 'sent')
    const channel = body.channel ?? answered.channel
    const parties =
      body.parties ??
      replyParties(
        {
          direction: answered.direction,
          parties: await stillHere(tx, ctx, await partiesOf(tx, id)),
        },
        { direction, channel },
      )
    if (parties.length === 0) throw new NoOneLeft()
    assertTurnFits(turnAsked(body) ?? null, { direction, channel })
    await assertPartiesVisible(registry, tx, ctx, parties)
    const project = body.projectId === undefined ? answered.projectId : body.projectId
    if (body.projectId) await assertProjectsVisible(tx, ctx.workspaceId, [body.projectId])
    const row = await insertMessage(tx, ctx, zone, {
      ...body,
      threadId: answered.threadId,
      direction,
      channel,
      parties,
      subject: body.subject === undefined ? answered.subject : body.subject,
      projectId: project,
    })
    if (wentOut(answered) && cameIn({ direction, channel })) {
      await eventLog(tx, ctx).append(subject(answered.id), 'replied', { by: row.id })
    }
    return getCommunication(tx, ctx.workspaceId, row.id)
  })
}

/**
 * A message that is not the last of its thread reads as saying nothing of whose turn it is,
 * whatever it said. Sent back that way, as an edit form does, it is no change: what it said
 * returns if the later messages go.
 */
async function changesOnly(
  tx: Tx,
  ctx: Actor,
  row: Communication,
  patch: UpdateCommunicationBody,
): Promise<UpdateCommunicationBody> {
  if ((await stillSaid(tx, ctx.workspaceId, [row])).size > 0) return patch
  const { turn, awaitingReply, followUpOn, ...rest } = patch
  return {
    ...rest,
    ...(turn ? { turn } : {}),
    ...(awaitingReply ? { awaitingReply } : {}),
    ...(followUpOn ? { followUpOn } : {}),
  }
}

export async function updateCommunication(
  registry: LinkRegistry,
  db: Queryable,
  ctx: Actor,
  zone: string,
  id: CommunicationId,
  asked: UpdateCommunicationBody,
): Promise<CommunicationRow> {
  return db.transaction(async (tx) => {
    await lockMessages(tx, ctx.workspaceId)
    const row = await lockCommunication(tx, ctx.workspaceId, id)
    const patch = await changesOnly(tx, ctx, row, asked)
    if (patch.parties) {
      await assertPartiesVisible(registry, tx, ctx, patch.parties, { written: true })
    }
    if (patch.projectId) await assertProjectsVisible(tx, ctx.workspaceId, [patch.projectId])
    const log = eventLog(tx, ctx)
    const set: Partial<Communication> = {}
    const fields = ['direction', 'channel', 'subject', 'body', 'projectId'] as const
    for (const field of fields) {
      const next = patch[field]
      if (next !== undefined && next !== row[field]) {
        ;(set as Record<string, unknown>)[field] = next
        await log.append(subject(id), 'field_changed', { field, from: row[field], to: next })
      }
    }
    if (patch.occurredAt !== undefined) {
      const next = new Date(patch.occurredAt)
      if (next.getTime() !== row.occurredAt.getTime()) {
        set.occurredAt = next
        await log.append(subject(id), 'field_changed', {
          field: 'occurredAt',
          from: row.occurredAt.toISOString(),
          to: next.toISOString(),
        })
      }
    }
    if (patch.attachments !== undefined) set.attachments = patch.attachments

    const direction = set.direction ?? row.direction
    const channel = set.channel ?? row.channel
    // Where you stood goes with a received email; a message that stops being one forgets it.
    const meAs =
      patch.meAs !== undefined
        ? patch.meAs
        : channel === 'email' && direction === 'received'
          ? row.meAs
          : null
    if (meAs !== row.meAs) set.meAs = meAs
    let parties = patch.parties ? once(patch.parties) : null
    const roles = parties || set.channel ? await emailRoles(tx, id) : undefined
    // Only an email has roles. Off one they are kept unsaid, and said again as it becomes one.
    const restored = !parties && set.channel === 'email'
    if (!parties && set.channel) {
      const current = await partiesOf(tx, id)
      parties = restored
        ? asAnEmail(current, roles!, direction)
        : current.map((p) => ({ ...p, role: null }))
    }
    // A change that sends no parties, and leaves the message what it was, never trips over one
    // recorded before roles were: only where you stood on it is judged.
    if (parties || set.direction || set.channel || patch.meAs !== undefined) {
      const problem = partyProblem({
        direction,
        channel,
        meAs,
        parties: parties ?? (await partiesOf(tx, id)),
      })
      // A received email with everyone placed and nobody in From stays sendable, as one that
      // was a call with no roles kept is left.
      const noSender =
        patch.parties &&
        channel === 'email' &&
        direction === 'received' &&
        parties!.every(
          (p) =>
            p.role === 'to' ||
            p.role === 'cc' ||
            (!p.role && p.type === 'organisation' && parties!.some((o) => o.type === 'person')),
        )
      const judged = problem?.path === 'parties' ? !noSender && !restored : true
      const asks = parties || set.direction || set.channel
      if (problem && judged && (problem.path === 'meAs' || asks)) {
        throw new DomainError('unprocessable', { detail: problem.message })
      }
    }

    const said = saidBy(row)
    // "Not awaiting", from a page that knows no other turn, says nothing of those.
    const asking =
      patch.turn === undefined && patch.awaitingReply === false && said.turn !== 'them'
        ? undefined
        : turnAsked(patch)
    if (asking !== undefined) assertTurnFits(asking, { direction, channel })
    // What it said goes when the message becomes one that cannot say it.
    const kept = turnFits(said.turn, { direction, channel }) ? said.turn : null
    const turn = asking === undefined ? kept : asking
    const given = patch.followUpOn === undefined && turn === said.turn ? said.on : patch.followUpOn
    const next =
      turn === said.turn && turn !== 'nobody' && turn !== null
        ? { turn, on: given ?? null }
        : withDay(turn, given, { channel, occurredAt: set.occurredAt ?? row.occurredAt }, zone)
    for (const [field, from, to] of [
      ['turn', said.turn, next.turn],
      ['followUpOn', said.on, next.on],
    ] as const) {
      if (from !== to) await log.append(subject(id), 'field_changed', { field, from, to })
    }
    if (next.turn !== said.turn || next.on !== said.on || direction !== row.direction) {
      Object.assign(set, storing(direction, next))
    }

    const from = row.threadId
    let to = from
    if (patch.threadId !== undefined && patch.threadId !== from) {
      await lockThread(tx, ctx.workspaceId, from)
      if (patch.threadId !== null) {
        await lockThread(tx, ctx.workspaceId, patch.threadId)
        to = patch.threadId
      } else {
        const others = await tx
          .select({ id: communications.id })
          .from(communications)
          .where(within(scoped(communications, ctx.workspaceId), eq(communications.threadId, from)))
          .limit(2)
        // Alone in its thread already: there is nothing to move out of.
        if (others.length > 1) to = await newThread(tx, ctx)
      }
      if (to !== from) {
        set.threadId = to
        await log.append(subject(id), 'thread_changed', { from, to })
      }
    }

    if (Object.keys(set).length > 0 || parties) {
      await tx
        .update(communications)
        .set({ ...set, updatedAt: ctx.now })
        .where(eq(communications.id, id))
    }
    if (parties) {
      await putParties(tx, id, parties, channel === 'email' ? undefined : roles)
      await leaveMessages(tx, ctx, subject(id))
    }
    if (to !== from) {
      await dropIfEmpty(tx, ctx, from)
      await touchThread(tx, ctx, to)
    }
    if (set.body !== undefined) await syncMentions(tx, ctx, subject(id), 'body', set.body)
    return getCommunication(tx, ctx.workspaceId, id)
  })
}

export async function renameThread(
  db: Db,
  ctx: Actor,
  id: CommunicationThreadId,
  title: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockMessages(tx, ctx.workspaceId)
    await lockThread(tx, ctx.workspaceId, id)
    await tx
      .update(communicationThreads)
      .set({ title, updatedAt: ctx.now })
      .where(eq(communicationThreads.id, id))
  })
}

/**
 * One message goes, and its thread with the last of them. What a person had put on it was
 * shown on the whole thread, so it stays there, on the latest of those left.
 */
export async function deleteCommunication(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  id: CommunicationId,
): Promise<DeletedResponse['undo']> {
  return db.transaction(async (tx) => {
    await lockDeletions(tx, ctx.workspaceId)
    await lockMessages(tx, ctx.workspaceId)
    const row = await lockCommunication(tx, ctx.workspaceId, id)
    await lockThread(tx, ctx.workspaceId, row.threadId)
    const message = await getCommunication(tx, ctx.workspaceId, id)
    const name = await partyNamer(registry, tx, ctx.workspaceId, [message])
    const [kept] = await tx
      .select({ id: communications.id })
      .from(communications)
      .where(
        within(
          scoped(communications, ctx.workspaceId),
          eq(communications.threadId, row.threadId),
          ne(communications.id, id),
        ),
      )
      .orderBy(desc(communications.occurredAt), desc(communications.id))
      .limit(1)
    const held = kept ? await handOverNoting(tx, ctx, 'communication', [id], kept.id) : []
    const parties = name(message.parties)
    const title = messageName({ ...message, parties })
    const project = row.projectId ? await projectPresent(tx, ctx.workspaceId, row.projectId) : null
    const undo = await bury(
      tx,
      ctx,
      [{ type: 'communication', id, title, place: { projectId: row.projectId } }],
      {
        type: 'communication',
        id,
        title,
        facts: {
          in: project ? { type: 'project', id: row.projectId!, title: project.name } : null,
          message: {
            channel: row.channel,
            direction: row.direction,
            names: parties.map((p) => p.name),
          },
        },
        rows: [
          // Its thread too: it goes with the last message of it.
          { table: 'communication_threads', where: sql`t.id = ${row.threadId}` },
          { table: 'communications', where: sql`t.id = ${id}` },
          { table: 'communication_parties', where: sql`t.communication_id = ${id}` },
        ],
        changed: [
          ...held,
          // Changed in nothing: it says that the thread stayed, so that its going since is known.
          ...(kept
            ? [
                {
                  table: 'communication_threads',
                  where: sql`t.id = ${row.threadId}`,
                  now: { id: row.threadId },
                },
              ]
            : []),
        ],
      },
    )
    await tx.delete(communications).where(eq(communications.id, row.id))
    await dropIfEmpty(tx, ctx, row.threadId)
    return undo
  })
}
