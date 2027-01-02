import type { WorkspaceId } from '@ctws/contracts'
import { and, asc, eq, lt, sql } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db/client'
import { instant } from '../../platform/db/time'
import { HOME_FIRST, IS_HOME } from '../auth/service'
import { workspaceMembers, workspaces } from '../auth/tables'

/** The private workspace of the owner of a team. */
async function homeOfOwner(tx: Tx, team: WorkspaceId): Promise<WorkspaceId> {
  const [owner] = await tx
    .select({ id: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, team), eq(workspaceMembers.role, 'owner')))
  const [home] = owner
    ? await tx
        .select({ id: workspaces.id })
        .from(workspaceMembers)
        .innerJoin(workspaces, IS_HOME)
        .where(eq(workspaceMembers.userId, owner.id))
        .orderBy(...HOME_FIRST)
        .limit(1)
    : []
  if (!home) throw new Error(`The team ${team} has no owner with a private workspace`)
  return home.id
}

/**
 * Removes one team, if its days are over still: a restore may have opened it since it was found.
 * One that somebody has, as a restore does, is left for the next time, and so is one in which a
 * change goes on for longer than a moment: the other teams wait for neither. Its files go at the
 * next sweep of files, which finds the bytes by their rows, so the rows outlive the team in the
 * private workspace of its owner.
 */
async function removeForEver(tx: Tx, team: WorkspaceId, now: Date): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`)
  const [over] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.id, team), lt(workspaces.deletedUntil, now)))
    .for('update', { skipLocked: true })
  if (!over) return
  const home = await homeOfOwner(tx, team)
  await tx.execute(sql`
    insert into file_deletes (id, file_id, owner_id, due_at)
    select gen_random_uuid(), f.id, null, ${instant(now)} from files f where f.workspace_id = ${team}
    on conflict (file_id) do update set owner_id = null, due_at = excluded.due_at`)
  await tx.execute(sql`update files set workspace_id = ${home} where workspace_id = ${team}`)
  await tx.delete(workspaces).where(eq(workspaces.id, team))
}

/**
 * Removes the teams whose days are over, each in a transaction of its own. It goes by the date of
 * the team alone: a mistake in the list of what was deleted removes none. One that fails does not
 * keep the others, and is tried again the next time.
 */
export async function sweepTeams(db: Db, now: Date): Promise<void> {
  const over = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(lt(workspaces.deletedUntil, now))
    .orderBy(asc(workspaces.deletedUntil))
  const failed: unknown[] = []
  for (const { id } of over) {
    await db.transaction((tx) => removeForEver(tx, id, now)).catch((err) => failed.push(err))
  }
  if (failed.length > 0) {
    throw new AggregateError(failed, `${failed.length} of ${over.length} teams were not removed`)
  }
}
