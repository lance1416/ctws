import type {
  DeletedResponse,
  ObjectType,
  TombstonePlace,
  TombstoneResponse,
  WorkspaceId,
} from '@ctws/contracts'
import { mentionAddress } from '@ctws/core'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { textMatches } from '../../platform/db/sql'
import { editedAt } from '../../platform/db/time'
import { type Entry, filesDue, keep } from '../deletions/keep'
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

/** How many tombstones one insert writes, below the parameters a statement can have. */
const AT_ONCE = 5000

/**
 * Buries things: writes each one's tombstone and clears what the shell kept about it, its change
 * log, its relations at either end, its resources and its reminder. A note hung on it stays, on
 * its own. The caller deletes the rows themselves, in the same transaction, after this.
 *
 * With `entry` all of it is copied first, with the kind's own rows, and the answer is what brings
 * it back; without, it is gone for good. The caller then holds `lockDeletions`.
 */
export async function bury(
  tx: Tx,
  ctx: Actor,
  graves: readonly Grave[],
  entry?: Entry,
): Promise<DeletedResponse['undo']> {
  if (graves.length === 0) return null
  const them = sql`(select * from unnest(
    ${sql.param(graves.map((g) => g.type))}::text[], ${sql.param(graves.map((g) => g.id))}::uuid[]))`
  const has = {
    events: sql`(t.object_type, t.object_id) in ${them}`,
    resources: sql`(t.owner_type, t.owner_id) in ${them}`,
    reminders: sql`(t.object_type, t.object_id) in ${them}`,
    save_marks: sql`t.workspace_id = ${ctx.workspaceId} and t.wrote = any(${sql.param(
      graves.map((g) => g.id),
    )}::uuid[])`,
    relations: sql`((t.from_type, t.from_id) in ${them} or (t.to_type, t.to_id) in ${them})`,
    unlinked_dismissed: sql`((t.target_type, t.target_id) in ${them}
      or (t.source_type, t.source_id) in ${them})`,
  }
  const pictures = sql`
    select f.id from resources t cross join lateral (values (t.icon_id), (t.image_id)) as f(id)
    where ${has.resources} and f.id is not null
    ${entry?.files ? sql`union ${entry.files}` : sql``}`
  const undo = entry
    ? await keep(tx, ctx, entry, {
        rows: Object.entries(has).map(([table, where]) => ({ table, where })),
        changed: [
          {
            table: 'notes',
            where: sql`(t.anchor_type, t.anchor_id) in ${them}`,
            // Put in a folder or pinned since, it is not hung up again: no note is both.
            now: {
              anchor_type: null,
              anchor_id: null,
              occurrence_id: null,
              folder_id: null,
              pinned_at: null,
            },
            edited: true,
          },
        ],
        files: pictures,
      })
    : null

  for (let i = 0; i < graves.length; i += AT_ONCE) {
    await tx
      .insert(tombstones)
      .values(
        graves.slice(i, i + AT_ONCE).map((g) => ({
          workspaceId: ctx.workspaceId,
          objectType: g.type,
          objectId: g.id,
          title: g.title,
          deletedAt: ctx.now,
          place: { ...NOWHERE, ...g.place },
          deletionId: undo?.deletionId ?? null,
        })),
      )
      .onConflictDoNothing()
  }
  await tx.execute(sql`delete from events t where ${has.events}`)
  await tx.execute(sql`delete from relations t where ${has.relations}`)
  // A resource's pictures go with it: at the next sweep, or once nothing can bring them back.
  await tx.execute(sql`
    insert into file_deletes (id, file_id, owner_id, due_at)
    select gen_random_uuid(), f.id, null, ${undo ? filesDue(undo) : ctx.now}
    from (${pictures}) f
    on conflict (file_id) do nothing`)
  await tx.execute(sql`delete from resources t where ${has.resources}`)
  // A note's are cleared where it is deleted: emptied by a save, its day has another to be written.
  await forgetMarks(
    tx,
    ctx.workspaceId,
    graves.filter((g) => g.type === 'task' || g.type === 'organisation').map((g) => g.id),
  )
  await tx.execute(sql`delete from reminders t where ${has.reminders}`)
  await tx.execute(sql`delete from unlinked_dismissed t where ${has.unlinked_dismissed}`)
  await tx.execute(sql`
    update notes set anchor_type = null, anchor_id = null, occurrence_id = null,
      updated_at = ${editedAt(ctx.now, sql`updated_at`)}
    where (anchor_type, anchor_id) in ${them}`)
  return undo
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
  // What is deleted and named it comes back naming the one it is now.
  await tx.execute(sql`
    update deletions
    set kept = replace(kept::text, ${goneId}, ${keptId})::jsonb,
      facts = replace(facts::text, ${goneId}, ${keptId})::jsonb
    where workspace_id = ${ctx.workspaceId} and kept is not null
      and strpos(kept::text || facts::text, ${goneId}) > 0`)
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
): Promise<Omit<TombstoneResponse, 'restore'> | null> {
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
  }
}
