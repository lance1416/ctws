import type { ObjectType, TombstonePlace, TombstoneResponse, WorkspaceId } from '@ctws/contracts'
import { mentionAddress } from '@ctws/core'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { textMatches } from '../../platform/db/sql'
import { editedAt } from '../../platform/db/time'
import { foldRelations, moveByHand } from '../relations'
import { moveResources } from '../resources/store'
import { forgetMarks } from '../saves'
import { tombstones } from './tables'

/** One thing going: what it is, what to call it afterwards, and where it was. */
export type Grave = {
  type: ObjectType
  id: string
  title: string
  place?: Partial<TombstonePlace>
}

const NOWHERE: TombstonePlace = {
  projectId: null,
  projectName: null,
  parentType: null,
  parentId: null,
  path: [],
}

/**
 * Buries things: writes each one's tombstone and clears what the shell kept about it, its change
 * log, its relations at either end, its resources and its reminder. A note hung on it stays, on
 * its own. The caller deletes the rows themselves, in the same transaction, after this.
 */
export async function bury(tx: Tx, ctx: Actor, graves: readonly Grave[]): Promise<void> {
  if (graves.length === 0) return
  await tx
    .insert(tombstones)
    .values(
      graves.map((g) => ({
        workspaceId: ctx.workspaceId,
        objectType: g.type,
        objectId: g.id,
        title: g.title,
        deletedAt: ctx.now,
        place: { ...NOWHERE, ...g.place },
      })),
    )
    .onConflictDoNothing()
  const ends = sql.join(
    graves.map((g) => sql`(${g.type}, ${g.id}::uuid)`),
    sql`, `,
  )
  await tx.execute(sql`delete from events where (object_type, object_id) in (${ends})`)
  await tx.execute(sql`
    delete from relations
    where (from_type, from_id) in (${ends}) or (to_type, to_id) in (${ends})`)
  // A resource's pictures go with it, at the next sweep.
  await tx.execute(sql`
    insert into file_deletes (id, file_id, owner_id, due_at)
    select gen_random_uuid(), f.id, null, ${ctx.now}
    from resources r
    cross join lateral (values (r.icon_id), (r.image_id)) as f(id)
    where (r.owner_type, r.owner_id) in (${ends}) and f.id is not null
    on conflict (file_id) do nothing`)
  await tx.execute(sql`delete from resources where (owner_type, owner_id) in (${ends})`)
  // A note's are cleared where it is deleted: emptied by a save, its day has another to be written.
  await forgetMarks(
    tx,
    ctx.workspaceId,
    graves.filter((g) => g.type === 'task' || g.type === 'organisation').map((g) => g.id),
  )
  await tx.execute(sql`delete from reminders where (object_type, object_id) in (${ends})`)
  await tx.execute(sql`
    delete from unlinked_dismissed
    where (target_type, target_id) in (${ends}) or (source_type, source_id) in (${ends})`)
  await tx.execute(sql`
    update notes set anchor_type = null, anchor_id = null, occurrence_id = null,
      updated_at = ${editedAt(ctx.now, sql`updated_at`)}
    where (anchor_type, anchor_id) in (${ends})`)
}

/**
 * After a person or an organisation is buried, or who is on a message is changed: one with nobody
 * left on it is nobody's turn. Who it was from and to stays on it, by the name in the tombstone.
 */
export async function leaveMessages(
  tx: Tx,
  ctx: Actor,
  of: { type: 'person' | 'organisation' | 'communication'; id: string },
): Promise<void> {
  const which =
    of.type === 'communication'
      ? sql`c.id = ${of.id}`
      : sql`c.id in (
        select communication_id from communication_parties
        where party_type = ${of.type} and party_id = ${of.id})`
  await tx.execute(sql`
    update communications c
    set awaiting_reply = false, follow_up_on = null, turn = 'nobody', turn_on = null,
      updated_at = ${ctx.now}
    where c.workspace_id = ${ctx.workspaceId}
      and (c.awaiting_reply or c.turn is distinct from 'nobody')
      and ${which}
      and not exists (
        select 1 from communication_parties p
        where p.communication_id = c.id and not exists (
          select 1 from tombstones t
          where t.object_type = p.party_type and t.object_id = p.party_id))`)
}

/** One reminder a thing: of two, the sooner day stands, with its line or else the other's. */
async function moveReminder(tx: Tx, type: ObjectType, goneId: string, keptId: string) {
  await tx.execute(sql`
    with taken as (
      delete from reminders where object_type = ${type} and object_id = ${goneId} returning *)
    insert into reminders as r (workspace_id, object_type, object_id, on_day, why, created_at)
    select workspace_id, object_type, ${keptId}::uuid, on_day, why, created_at from taken
    on conflict (object_type, object_id) do update set
      on_day = least(r.on_day, excluded.on_day),
      why = case when excluded.on_day < r.on_day
        then coalesce(excluded.why, r.why) else coalesce(r.why, excluded.why) end`)
}

/**
 * Before one row of a thing is deleted and others of it stay, gives one of those what a person has
 * put on it: its connections, web links and reminder were shown on the whole thing.
 */
export async function handOver(
  tx: Tx,
  ctx: Actor,
  type: ObjectType,
  goneId: string,
  keptId: string,
): Promise<void> {
  const [gone, kept] = [
    { type, id: goneId },
    { type, id: keptId },
  ]
  await moveByHand(tx, ctx, gone, kept)
  await moveResources(tx, ctx, gone, kept)
  await moveReminder(tx, type, goneId, keptId)
}

/**
 * Moves what the shell and the notes hold of a thing onto the one it is folded into: relations,
 * resources, the reminder, the notes on it, and the places a text names it. The caller deletes
 * the row itself, in the same transaction.
 */
export async function fold(
  tx: Tx,
  ctx: Actor,
  type: ObjectType,
  goneId: string,
  keptId: string,
): Promise<void> {
  await foldRelations(tx, ctx, { type, id: goneId }, { type, id: keptId })
  await tx.execute(sql`
    update resources set owner_id = ${keptId}
    where owner_type = ${type} and owner_id = ${goneId}`)
  await moveReminder(tx, type, goneId, keptId)
  // Where the thing goes, the text is not: nothing here stamps a note or a task as edited.
  await tx.execute(sql`
    update notes set anchor_id = ${keptId}
    where anchor_type = ${type} and anchor_id = ${goneId}`)
  const was = mentionAddress(type, goneId)
  const now = mentionAddress(type, keptId)
  for (const [table, column] of [
    ['notes', 'body'],
    ['tasks', 'notes'],
    ['communications', 'body'],
    ['people', 'note'],
    ['organisations', 'note'],
  ].map((names) => names.map((name) => sql.identifier(name)))) {
    await tx.execute(sql`
      update ${table} set ${column} = replace(${column}, ${was}, ${now})
      where workspace_id = ${ctx.workspaceId} and strpos(${column}, ${was}) > 0`)
  }
  await tx.execute(sql`
    with taken as (
      delete from unlinked_dismissed
      where workspace_id = ${ctx.workspaceId}
        and ((target_type = ${type} and target_id = ${goneId}) or strpos(excerpt, ${was}) > 0)
      returning *)
    insert into unlinked_dismissed
      (workspace_id, target_type, target_id, source_type, source_id, excerpt, created_at)
    select workspace_id, target_type,
      case when target_type = ${type} and target_id = ${goneId} then ${keptId}::uuid
        else target_id end,
      source_type, source_id, replace(excerpt, ${was}, ${now}), created_at
    from taken
    on conflict do nothing`)
}

/** What each of these was called, of those that are deleted. */
export async function namesOfDeleted(
  q: Queryable,
  workspaceId: WorkspaceId,
  type: ObjectType,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await q
    .select({ id: tombstones.objectId, title: tombstones.title })
    .from(tombstones)
    .where(
      and(
        eq(tombstones.workspaceId, workspaceId),
        eq(tombstones.objectType, type),
        inArray(tombstones.objectId, [...ids]),
      ),
    )
  return new Map(rows.map((r) => [r.id, r.title]))
}

/** The deleted things of a kind that had this text in their name. */
export async function deletedNamed(
  q: Queryable,
  workspaceId: WorkspaceId,
  type: ObjectType,
  text: string,
): Promise<string[]> {
  const rows = await q
    .select({ id: tombstones.objectId })
    .from(tombstones)
    .where(
      and(
        eq(tombstones.workspaceId, workspaceId),
        eq(tombstones.objectType, type),
        textMatches(['tombstones.title'], text),
      ),
    )
  return rows.map((r) => r.id)
}

export async function getTombstone(
  q: Queryable,
  workspaceId: WorkspaceId,
  subject: { type: ObjectType; id: string },
): Promise<TombstoneResponse | null> {
  const [row] = await q
    .select()
    .from(tombstones)
    .where(
      and(
        eq(tombstones.workspaceId, workspaceId),
        eq(tombstones.objectType, subject.type),
        eq(tombstones.objectId, subject.id),
      ),
    )
  if (!row) return null
  return {
    type: row.objectType,
    id: row.objectId,
    title: row.title,
    deletedAt: row.deletedAt.toISOString(),
    place: row.place,
    restore: null,
  }
}
