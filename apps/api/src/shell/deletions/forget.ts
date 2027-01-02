import { type DeletionId, OBJECT_TYPES, RESTORE_DAYS, workspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db, Tx } from '../../platform/db/client'
import { lockDeletions } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { sqlValues } from '../../platform/db/sql'
import { instant } from '../../platform/db/time'
import { keepLent } from '../reminders/lent'
import type { Everybody } from '../reminders/mine'
import { MoreThanAskedError } from './errors'
import { handOnHeld } from './held'
import { canComeBack, ofWorkspace } from './keep'

/** What was lent by the things of these deletes is of those that have it: they do not come back. */
async function keepTheirs(tx: Tx, ctx: Everybody, deletions: readonly string[]): Promise<void> {
  for (const type of ['communication', 'meeting'] as const) {
    const gone = rowsOf(
      await tx.execute(sql`
        select object_id::text as id from tombstones
        where deletion_id = any(${sql.param([...deletions])}::uuid[]) and object_type = ${type}`),
      z.object({ id: z.string() }),
    )
    await keepLent(
      tx,
      ctx,
      type,
      gone.map((g) => g.id),
    )
  }
}

/**
 * Deletes entries for ever: the copy, the files at the next sweep, and every name of what went,
 * also where another deleted thing says it was in it. The tombstones stay, and say only that
 * something of that kind was deleted then. A team is there still, closed: its days end now, and the
 * next clean-up removes it.
 */
export async function forget(tx: Tx, ctx: Actor, ids: readonly DeletionId[]): Promise<void> {
  if (ids.length === 0) return
  const { workspaceId, now } = ctx
  await handOnHeld(tx, ctx, ids)
  await keepTheirs(tx, ctx, ids)
  const which = sql`any(${sql.param([...ids])}::uuid[])`
  await tx.execute(sql`
    update file_deletes f set due_at = ${instant(now)}
    from deletions d, jsonb_array_elements_text(d.kept -> 'files') as file(id)
    where d.id = ${which} and f.file_id = file.id::uuid`)
  // A folder and a web link have no tombstone. A meeting without one is there still: only the end
  // of its series went, and its name stays where it is.
  const gone = rowsOf(
    await tx.execute(sql`
      select object_id::text as id from tombstones where deletion_id = ${which}
      union
      select object_id::text from deletions
      where id = ${which} and object_type not in (${sqlValues(OBJECT_TYPES)})`),
    z.object({ id: z.string() }),
  ).map((r) => r.id)
  const them = sql`any(${sql.param(gone)}::text[])`
  // What was under it names it in its path, however deep, and kept no id for each name there.
  await tx.execute(sql`
    with recursive under(type, id) as (
      select object_type, object_id from tombstones
      where workspace_id = ${workspaceId} and place ->> 'parentId' = ${them}
      union
      select t.object_type, t.object_id from tombstones t
      join under u on t.place ->> 'parentId' = u.id::text
      where t.workspace_id = ${workspaceId}
    )
    update tombstones t set place = place || '{"path": []}'
    from under u where t.object_type = u.type and t.object_id = u.id`)
  await tx.execute(sql`
    update tombstones set place = place || '{"projectName": null}'
    where workspace_id = ${workspaceId} and place ->> 'projectId' = ${them}`)
  await tx.execute(sql`
    update deletions d set facts = jsonb_set(facts, '{in,title}', '""')
    where ${ofWorkspace(workspaceId)} and facts -> 'in' ->> 'id' = ${them}`)
  await tx.execute(sql`
    update tombstones set title = '', place = '{"projectId": null, "projectName": null,
      "parentType": null, "parentId": null, "path": []}'
    where deletion_id = ${which}`)
  await tx.execute(sql`
    update workspaces w set deleted_until = ${instant(now)} from deletions d
    where d.id = ${which} and d.object_type = 'team' and w.id = d.object_id
      and d.restored_at is null and w.deleted_until is not null`)
  await tx.execute(sql`delete from deletions where id = ${which}`)
}

/**
 * Deletes for ever all there is up to `upTo`, the newest the person was asked about. A delete that
 * began before that one and ended after it can be among them unseen: more than `count`, and
 * nothing goes.
 */
export async function emptyDeletions(
  db: Db,
  ctx: Actor,
  { upTo, count }: { upTo: Date; count: number },
): Promise<number> {
  return db.transaction(async (tx) => {
    await lockDeletions(tx, ctx.workspaceId)
    const ids = rowsOf(
      await tx.execute(sql`
        select d.id from deletions d
        where ${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)}
          and date_trunc('milliseconds', d.deleted_at) <= ${instant(upTo)}
        for update`),
      z.object({ id: z.string() }),
    ).map((r) => r.id as DeletionId)
    if (ids.length > count) throw new MoreThanAskedError()
    await forget(tx, ctx, ids)
    return ids.length
  })
}

/**
 * Takes the copy and the names out of what can no longer be brought back, each workspace in a
 * transaction of its own, and the bare rows after as long again. A workspace that fails does not
 * keep the others, and is tried again the next time.
 */
export async function sweepDeletions(db: Db, now: Date): Promise<void> {
  const isOver = sql`d.until < ${instant(now)}
    and (d.kept is not null or d.facts is not null or d.title <> '')`
  const found = rowsOf(
    await db.execute(sql`
      select distinct d.workspace_id::text as id, w.kind = 'team' as "isTeam"
      from deletions d join workspaces w on w.id = d.workspace_id where ${isOver}`),
    z.object({ id: workspaceId, isTeam: z.boolean() }),
  )
  const failed: unknown[] = []
  for (const { id, isTeam } of found) {
    const ctx = { workspaceId: id, isTeam, now }
    const empty = async (tx: Tx) => {
      await lockDeletions(tx, id)
      const over = rowsOf(
        await tx.execute(sql`
          select d.id::text as id from deletions d
          where ${ofWorkspace(id)} and ${isOver} for update`),
        z.object({ id: z.string() }),
      ).map((d) => d.id)
      await handOnHeld(tx, ctx, over)
      await keepTheirs(tx, ctx, over)
      await tx.execute(sql`
        update deletions set kept = null, facts = null, title = ''
        where id = any(${sql.param(over)}::uuid[])`)
    }
    await db.transaction(empty).catch((err) => failed.push(err))
  }
  await db.execute(sql`
    with old as (
      select id from deletions
      where until < ${instant(now)} and kept is null and (restored_at is not null
        or until < ${instant(now)} - make_interval(days => ${RESTORE_DAYS}::int))
      for update skip locked)
    delete from deletions d using old where d.id = old.id`)
  if (failed.length > 0) {
    throw new AggregateError(
      failed,
      `What was deleted in ${failed.length} of ${found.length} workspaces was not cleaned up`,
    )
  }
}
