import {
  type ObjectType,
  type RelationId,
  relationId,
  type RelationResponse,
  type WorkspaceId,
} from '@ctws/contracts'
import { mentionAddress, mentionsIn } from '@ctws/core'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { DomainError, NotFound } from '../../platform/errors'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { eventLog } from '../events'
import { assertStill } from '../members'
import { type Relation, relations } from './tables'

/** One end of a relation. */
export type Endpoint = { type: ObjectType; id: string }

export const toRelationResponse = (r: Relation): RelationResponse => ({
  id: r.id,
  from: { type: r.fromType, id: r.fromId },
  to: { type: r.toType, id: r.toId },
  origin: r.origin,
  note: r.note,
  excerpt: r.excerpt,
  createdAt: r.createdAt.toISOString(),
})

/** Both ends hear about a relation coming or going. */
async function logBoth(
  tx: Tx,
  ctx: Actor,
  type: 'relation_added' | 'relation_removed',
  r: Pick<Relation, 'fromType' | 'fromId' | 'toType' | 'toId' | 'origin'>,
): Promise<void> {
  await eventLog(tx, ctx).appendAll([
    {
      subject: { type: r.fromType, id: r.fromId },
      type,
      payload: { to: { type: r.toType, id: r.toId }, origin: r.origin },
    },
    {
      subject: { type: r.toType, id: r.toId },
      type,
      payload: { to: { type: r.fromType, id: r.fromId }, origin: r.origin },
    },
  ])
}

/**
 * Relates two things by hand. One already there is the state asked for: it is answered with, and
 * `created` says which. A note given is written on it; without one its own stays. The caller has checked both ends are visible.
 */
export async function addRelation(
  tx: Tx,
  ctx: Actor,
  { from, to, note }: { from: Endpoint; to: Endpoint; note?: string | null | undefined },
  /** Every id of each end, where one thing is several rows. */
  same: { from: string[]; to: string[] } = { from: [from.id], to: [to.id] },
): Promise<{ relation: Relation; created: boolean }> {
  // The pair may already be related from the other end: a relation has no direction.
  const [either] = await tx
    .select()
    .from(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        eq(relations.origin, 'manual'),
        or(
          and(
            eq(relations.fromType, from.type),
            inArray(relations.fromId, same.from),
            eq(relations.toType, to.type),
            inArray(relations.toId, same.to),
          ),
          and(
            eq(relations.fromType, to.type),
            inArray(relations.fromId, same.to),
            eq(relations.toType, from.type),
            inArray(relations.toId, same.from),
          ),
        ),
      ),
    )
  if (either) return { relation: await noted(tx, ctx, either, note), created: false }
  const [added] = await tx
    .insert(relations)
    .values({
      id: newId(relationId),
      workspaceId: ctx.workspaceId,
      fromType: from.type,
      fromId: from.id,
      toType: to.type,
      toId: to.id,
      origin: 'manual',
      note: note ?? null,
      notedById: note ? ctx.by : null,
      createdAt: ctx.now,
    })
    .onConflictDoNothing()
    .returning()
  if (added) {
    await logBoth(tx, ctx, 'relation_added', added)
    return { relation: added, created: true }
  }
  const [there] = await tx
    .select()
    .from(relations)
    .where(
      and(
        eq(relations.fromType, from.type),
        eq(relations.fromId, from.id),
        eq(relations.toType, to.type),
        eq(relations.toId, to.id),
        eq(relations.origin, 'manual'),
      ),
    )
  return there
    ? { relation: await noted(tx, ctx, there, note), created: false }
    : addRelation(tx, ctx, { from, to, note }, same)
}

const noted = async (tx: Tx, ctx: Actor, there: Relation, note: string | null | undefined) =>
  note && note !== there.note ? writeNote(tx, ctx, there.id, note) : there

async function writeNote(
  tx: Tx,
  ctx: Actor,
  id: RelationId,
  note: string | null,
): Promise<Relation> {
  const [updated] = await tx
    .update(relations)
    .set({ note, notedById: ctx.by })
    .where(eq(relations.id, id))
    .returning()
  return updated!
}

/** One relation in this workspace, if it is there; another workspace's is not. */
export async function findRelation(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: RelationId,
): Promise<Relation | undefined> {
  const [row] = await q
    .select()
    .from(relations)
    .where(within(scoped(relations, workspaceId), eq(relations.id, id)))
  return row
}

export async function getRelation(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: RelationId,
): Promise<Relation> {
  const row = await findRelation(q, workspaceId, id)
  if (!row) throw new NotFound('Relation')
  return row
}

/** Changes the line of why on a relation made by hand. */
export async function noteRelation(
  tx: Tx,
  ctx: Actor,
  id: RelationId,
  note: string | null,
): Promise<Relation> {
  const row = await getRelation(tx, ctx.workspaceId, id)
  if (row.origin !== 'manual') throw new MentionIsReadOnly()
  return writeNote(tx, ctx, id, note)
}

/** Locks a relation and throws when its line of why is not as the change that `next` undoes left it. */
export async function assertLineStill(
  tx: Tx,
  ctx: Actor,
  id: RelationId,
  ifStill: { note: string | null },
  next: { note?: string | null },
): Promise<void> {
  const [row] = await tx
    .select()
    .from(relations)
    .where(within(scoped(relations, ctx.workspaceId), eq(relations.id, id)))
    .for('update')
  if (!row) return
  // Where there was no line and is none, whoever took one away since has nothing to lose.
  const by = row.note === null && ifStill.note === null ? null : row.notedById
  await assertStill(tx, ctx, { ifStill, next, now: row }, () => Promise.resolve(by))
}

/**
 * Removes a relation made by hand, and any other that relates the same two things by another of
 * their rows. One a mention made goes when the mention does.
 */
export async function removeRelation(
  tx: Tx,
  ctx: Actor,
  id: RelationId,
  idsOf: (end: Endpoint) => Promise<string[]> = async (end) => [end.id],
): Promise<void> {
  const row = await getRelation(tx, ctx.workspaceId, id)
  if (row.origin !== 'manual') throw new MentionIsReadOnly()
  const from = { type: row.fromType, id: row.fromId }
  const to = { type: row.toType, id: row.toId }
  const [froms, tos] = [await idsOf(from), await idsOf(to)]
  const joins = (a: Endpoint, as: string[], b: Endpoint, bs: string[]) =>
    and(
      eq(relations.fromType, a.type),
      inArray(relations.fromId, as),
      eq(relations.toType, b.type),
      inArray(relations.toId, bs),
    )
  await tx
    .delete(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        eq(relations.origin, 'manual'),
        or(joins(from, froms, to, tos), joins(to, tos, from, froms)),
      ),
    )
  await logBoth(tx, ctx, 'relation_removed', row)
}

/**
 * Moves what is related by hand to `gone`, a row of a thing about to be deleted, onto `kept`,
 * another of its rows. What a text mentions goes with the text.
 */
export async function moveByHand(
  tx: Tx,
  ctx: Actor,
  gone: Endpoint,
  kept: Endpoint,
): Promise<void> {
  await tx
    .delete(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        eq(relations.origin, 'mention'),
        or(
          and(eq(relations.fromType, gone.type), eq(relations.fromId, gone.id)),
          and(eq(relations.toType, gone.type), eq(relations.toId, gone.id)),
        ),
      ),
    )
  await foldRelations(tx, ctx, gone, kept, { handedOver: true })
}

/**
 * Gives `to` the relations made by hand on `from`, at either end, as they were made: what a
 * repeating task's next one keeps. Nothing is logged, since nobody has done anything to `to` yet.
 * A mention belongs to the text that makes it and is not copied.
 *
 * `newer` says which of the things at the far ends have one that stands for them now, by their ids:
 * the copy goes to that one, once for each.
 */
export async function copyRelations(
  tx: Tx,
  ctx: Actor,
  from: Endpoint,
  to: Endpoint,
  newer: (far: Endpoint[]) => Promise<ReadonlyMap<string, string>>,
): Promise<void> {
  const rows = await tx
    .select()
    .from(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        eq(relations.origin, 'manual'),
        or(
          and(eq(relations.fromType, from.type), eq(relations.fromId, from.id)),
          and(eq(relations.toType, from.type), eq(relations.toId, from.id)),
        ),
      ),
    )
  if (rows.length === 0) return
  const isFrom = (r: (typeof rows)[number]) => r.fromType === from.type && r.fromId === from.id
  const ends = rows.map((r) =>
    isFrom(r) ? { type: r.toType, id: r.toId } : { type: r.fromType, id: r.fromId },
  )
  const stands = await newer(ends)
  const copies = new Map<string, Relation>()
  // Those that stay as they are first: one moved onto the same far end gives way to it.
  const moved = (i: number) => Number(stands.has(ends[i]!.id))
  for (const i of rows.map((_, i) => i).sort((a, b) => moved(a) - moved(b))) {
    const r = rows[i]!
    const end = ends[i]!
    // Never onto the pair's own ends: a link to an older one of the same series stays.
    const stand = stands.get(end.id)
    const id = stand && stand !== from.id && stand !== to.id ? stand : end.id
    const key = `${end.type}:${id}`
    if (copies.has(key)) continue
    copies.set(key, {
      ...r,
      id: newId(relationId),
      ...(isFrom(r)
        ? { fromType: to.type, fromId: to.id, toId: id }
        : { toType: to.type, toId: to.id, fromId: id }),
    })
  }
  await tx.insert(relations).values([...copies.values()])
}

/**
 * Puts on `to` the relations by hand that `from`, a task about to go, has with tasks made after it
 * and that `to` has not.
 */
export async function moveLaterLinks(
  tx: Tx,
  ctx: Actor,
  from: { id: string; createdAt: Date },
  to: Endpoint,
): Promise<void> {
  const since = from.createdAt.toISOString()
  for (const [near, far] of [
    ['from', 'to'],
    ['to', 'from'],
  ] as const) {
    const [type, id, otherType, otherId] = [
      `${near}_type`,
      `${near}_id`,
      `${far}_type`,
      `${far}_id`,
    ].map((name) => sql.identifier(name))
    await tx.execute(sql`
      update relations r set ${id} = ${to.id}
      where r.workspace_id = ${ctx.workspaceId} and r.origin = 'manual'
        and r.${type} = 'task' and r.${id} = ${from.id} and r.${otherType} = 'task'
        and r.${otherId} <> ${to.id}
        and r.${otherId} in (select id from tasks where created_at >= ${since}::timestamptz)
        and not exists (
          select 1 from relations x where x.origin = 'manual'
            and ((x.from_id = ${to.id} and x.to_id = r.${otherId})
              or (x.to_id = ${to.id} and x.from_id = r.${otherId})))`)
  }
}

/**
 * Moves what relates `gone` onto `kept`, the thing it is folded into, mentions reading as the
 * rewritten text will. A relation that would then join a thing to itself, or repeat one already
 * there, goes; its line of why is kept on the one that stays, after any that one has.
 *
 * `handedOver`: `gone` goes as a row of a thing that stays, and no text is rewritten. A relation
 * between the two rows themselves stays on `gone`, to go and come back with it, and so does one
 * that `kept` already has.
 */
export async function foldRelations(
  tx: Tx,
  ctx: Actor,
  gone: Endpoint,
  kept: Endpoint,
  { handedOver = false }: { handedOver?: boolean } = {},
): Promise<void> {
  const [was, now] = [gone, kept].map((e) => mentionAddress(e.type, e.id)) as [string, string]
  const at = (type: ObjectType, id: string, e: Endpoint) => type === e.type && id === e.id
  const found = await tx
    .select()
    .from(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        or(
          ...[gone, kept].flatMap((e) => [
            and(eq(relations.fromType, e.type), eq(relations.fromId, e.id)),
            and(eq(relations.toType, e.type), eq(relations.toId, e.id)),
          ]),
          ...(handedOver ? [] : [sql`strpos(${relations.excerpt}, ${was}) > 0`]),
        ),
      ),
    )
  const between = (r: Relation) =>
    (at(r.fromType, r.fromId, gone) && at(r.toType, r.toId, kept)) ||
    (at(r.fromType, r.fromId, kept) && at(r.toType, r.toId, gone))
  const rows = handedOver ? found.filter((r) => !between(r)) : found
  const folded = rows.map((row) => {
    const next = {
      ...row,
      fromId: at(row.fromType, row.fromId, gone) ? kept.id : row.fromId,
      toId: at(row.toType, row.toId, gone) ? kept.id : row.toId,
      excerpt: (handedOver ? row.excerpt : row.excerpt?.replaceAll(was, now)) ?? null,
    }
    const moved =
      next.fromId !== row.fromId || next.toId !== row.toId || next.excerpt !== row.excerpt
    return { next, moved }
  })
  // One made by hand has no direction; a mention's is from the text that makes it.
  const keyOf = ({ fromType, fromId, toType, toId, origin, excerpt }: Relation) => {
    const ends = [`${fromType}:${fromId}`, `${toType}:${toId}`]
    if (origin === 'manual') ends.sort()
    return JSON.stringify([origin, ...ends, excerpt])
  }
  const stays = new Map<string, Relation>()
  const drop: Relation[] = []
  const change: Relation[] = []
  // Those that are already as they will be come first: what moves gives way to them.
  for (const { next, moved } of folded.sort((a, b) => Number(a.moved) - Number(b.moved))) {
    const self = next.fromType === next.toType && next.fromId === next.toId
    const there = stays.get(keyOf(next))
    if (self || there) {
      if (!handedOver) drop.push(next)
      const said = there?.note?.split('; ') ?? []
      const reasons = next.note?.split('; ').filter((r) => !said.includes(r)) ?? []
      if (there && reasons.length > 0) {
        there.note = [...said, ...reasons].join('; ')
        there.notedById = ctx.by
        if (!change.includes(there)) change.push(there)
      }
      continue
    }
    stays.set(keyOf(next), next)
    if (moved) change.push(next)
  }
  if (drop.length > 0) {
    await tx.delete(relations).where(
      inArray(
        relations.id,
        drop.map((r) => r.id),
      ),
    )
  }
  for (const { id, fromId, toId, excerpt, note, notedById } of change) {
    await tx
      .update(relations)
      .set({ fromId, toId, excerpt, note, notedById })
      .where(eq(relations.id, id))
  }
}

/**
 * Makes the mention relations from one field of one thing match the text it now holds:
 * a sentence that newly mentions something adds one, a sentence that no longer does removes it.
 * Mentions of things this workspace cannot see are kept too: the read drops what it cannot
 * resolve, and a thing that comes back is related again without the text changing.
 */
export async function syncMentions(
  tx: Tx,
  ctx: Actor,
  from: Endpoint,
  field: string,
  text: string | null | undefined,
): Promise<void> {
  const wanted = mentionsIn(text).filter((m) => !(m.type === from.type && m.id === from.id))
  const have = await tx
    .select()
    .from(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        eq(relations.fromType, from.type),
        eq(relations.fromId, from.id),
        eq(relations.origin, 'mention'),
        eq(relations.field, field),
      ),
    )
  const key = (m: { type: string; id: string; excerpt: string }) => `${m.type}:${m.id}:${m.excerpt}`
  const keep = new Set(wanted.map(key))
  const gone = have.filter(
    (r) => !keep.has(key({ type: r.toType, id: r.toId, excerpt: r.excerpt! })),
  )
  const had = new Set(have.map((r) => key({ type: r.toType, id: r.toId, excerpt: r.excerpt! })))
  const fresh = wanted.filter((m) => !had.has(key(m)))

  if (gone.length > 0) {
    await tx.delete(relations).where(
      inArray(
        relations.id,
        gone.map((r) => r.id),
      ),
    )
    for (const r of gone) await logBoth(tx, ctx, 'relation_removed', r)
  }
  for (const m of fresh) {
    const [added] = await tx
      .insert(relations)
      .values({
        id: newId(relationId),
        workspaceId: ctx.workspaceId,
        fromType: from.type,
        fromId: from.id,
        toType: m.type,
        toId: m.id,
        origin: 'mention',
        field,
        excerpt: m.excerpt,
        createdAt: ctx.now,
      })
      .onConflictDoNothing()
      .returning()
    if (added) await logBoth(tx, ctx, 'relation_added', added)
  }
}

/**
 * Puts back a relation made by hand that was removed, as it was. The two related again meanwhile
 * keep the one they have.
 */
export async function restoreRelation(
  tx: Tx,
  ctx: Actor,
  was: { id: RelationId; from: Endpoint; to: Endpoint; note: string | null; createdAt: Date },
): Promise<void> {
  const { from, to } = was
  const either = await tx
    .select({ id: relations.id })
    .from(relations)
    .where(
      within(
        scoped(relations, ctx.workspaceId),
        eq(relations.origin, 'manual'),
        or(
          ...[
            [from, to],
            [to, from],
          ].map(([a, b]) =>
            and(
              eq(relations.fromType, a!.type),
              eq(relations.fromId, a!.id),
              eq(relations.toType, b!.type),
              eq(relations.toId, b!.id),
            ),
          ),
        ),
      ),
    )
  if (either.length > 0) return
  const [added] = await tx
    .insert(relations)
    .values({
      id: was.id,
      workspaceId: ctx.workspaceId,
      fromType: from.type,
      fromId: from.id,
      toType: to.type,
      toId: to.id,
      origin: 'manual',
      note: was.note,
      createdAt: was.createdAt > ctx.now ? ctx.now : was.createdAt,
    })
    .onConflictDoNothing()
    .returning()
  // Its id is another relation's: not one that was here.
  if (!added) throw new DomainError('conflict', { detail: 'that link cannot be put back' })
  await logBoth(tx, ctx, 'relation_added', added)
}

/** A relation a mention made is changed by editing the text, not here. */
export class MentionIsReadOnly extends Error {
  constructor() {
    super('this link comes from a mention; edit the text instead')
  }
}
