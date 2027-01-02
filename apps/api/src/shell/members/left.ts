import type { UserId, WorkspaceId } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { eventLog } from '../events/log'
import { whoAre } from './who'

/**
 * Says in the history of these tasks that their person, `userId`, is not in the team any more, by
 * the name of now. It stands, whoever gives the task on and however soon; and it is no work on
 * the task (`left`).
 */
export async function sayPersonLeft(
  tx: Tx,
  ctx: Actor,
  userId: UserId,
  taskIds: readonly string[],
): Promise<void> {
  const who = (await whoAre(tx, [userId])).get(userId)
  if (!who) return
  const payload = { from: { id: who.id, name: who.name }, to: null, left: true, stands: true }
  await eventLog(tx, ctx).appendToEach({ type: 'task', ids: taskIds }, 'assignee_changed', payload)
}

/** The event of a task under the alias says that its person left: nobody did anything to it. */
export const isPersonLeftSql = (event: string): SQL => sql`(
  ${ident(event)}.type = 'assignee_changed'
  and ${ident(event)}.payload -> 'left' is not distinct from 'true'
)`

/** The tasks of a member, locked, so that nobody changes whose they are meanwhile. */
export async function lockTasksOf(
  tx: Tx,
  workspaceId: WorkspaceId,
  userId: UserId,
): Promise<string[]> {
  const rows = rowsOf(
    await tx.execute(sql`
      select id from tasks
      where workspace_id = ${workspaceId} and assignee_id = ${userId} and deleted_at is null
      order by id for no key update`),
    z.object({ id: z.string() }),
  )
  return rows.map((row) => row.id)
}
