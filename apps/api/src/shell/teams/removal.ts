import type { DeletedResponse, WorkspaceId } from '@ctws/contracts'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import type { Db } from '../../platform/db/client'
import { lockDeletions } from '../../platform/db/locks'
import type { Actor } from '../../platform/db/scope'
import { NotAMemberError } from '../auth/errors'
import { isOpenTeam } from '../auth/membership'
import { workspaceMembers, workspaces } from '../auth/tables'
import { keep, type Restorable, RestoreExpiredError } from '../deletions'
import { type Sender, trace } from '../trace/store'
import { OtherNameError } from './errors'

const NO_FILES = sql`select null::uuid as id where false`

/**
 * Closes the team of `ctx`, and puts it in the private list of its owner, whose `homeId` is. All in
 * it stays as it is, so the entry has an empty copy and a restore only opens the team again.
 */
export async function removeTeam(
  db: Db,
  { homeId, from, ...ctx }: Actor & { homeId: WorkspaceId; from: Sender },
  name: string,
): Promise<DeletedResponse> {
  const team = ctx.workspaceId
  return db.transaction(async (tx) => {
    // Before the workspace and all that comes after it: nothing that holds one of those asks for it.
    await lockDeletions(tx, homeId)
    const [open] = await tx
      .select({ name: workspaces.name, color: workspaces.color })
      .from(workspaces)
      .where(and(eq(workspaces.id, team), isOpenTeam(true)))
      .for('update')
    if (!open) throw new NotAMemberError()
    if (open.name !== name) throw new OtherNameError()
    const people = await tx.$count(workspaceMembers, eq(workspaceMembers.workspaceId, team))
    const undo = await keep(
      tx,
      { ...ctx, workspaceId: homeId },
      { type: 'team', id: team, title: name, facts: { people, color: open.color }, rows: [] },
      { rows: [], changed: [], files: NO_FILES },
    )
    await tx
      .update(workspaces)
      .set({ deletedUntil: new Date(undo.until) })
      .where(eq(workspaces.id, team))
    await trace(tx, from, 'team_deleted', { userId: ctx.by, teamId: team })
    return { undo }
  })
}

/** A team comes back by being opened. */
export const teamRestorable: Restorable = {
  type: 'team',
  async place(tx, _ctx, { id }) {
    // Waits for a clean-up that has it, and then finds nothing.
    const opened = await tx
      .update(workspaces)
      .set({ deletedUntil: null })
      .where(and(eq(workspaces.id, id as WorkspaceId), isNotNull(workspaces.deletedUntil)))
      .returning({ id: workspaces.id })
    if (opened.length === 0) throw new RestoreExpiredError()
    return {}
  },
  async present(q, _reader, id) {
    const [open] = await q
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(and(eq(workspaces.id, id as WorkspaceId), isOpenTeam(true)))
    return open ? { title: open.name!, in: null, archived: false } : null
  },
}
