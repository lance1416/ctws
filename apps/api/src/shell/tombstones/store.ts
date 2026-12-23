import type { ObjectType, TombstonePlace, TombstoneResponse, WorkspaceId } from '@ctws/contracts'
import { and, eq, sql } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { editedAt } from '../../platform/db/time'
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
    graves.filter((g) => g.type === 'task').map((g) => g.id),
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
  }
}
