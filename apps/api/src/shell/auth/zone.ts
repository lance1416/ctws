import type { WorkspaceId } from '@ctws/contracts'
import { dayIn } from '@ctws/core'
import { eq } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import { users, workspaceMembers } from './tables'

/** Today in the zone of the account a workspace is, for a reader that has no request. */
export async function todayIn(q: Queryable, workspaceId: WorkspaceId, now: Date): Promise<string> {
  const [row] = await q
    .select({ timezone: users.timezone })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .limit(1)
  return dayIn(now, row?.timezone ?? 'UTC')
}
