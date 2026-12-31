import type { WorkspaceId } from '@ctws/contracts'
import { dayIn } from '@ctws/core'
import { eq } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import { users, workspaceMembers } from './tables'

/** The zone of the account a workspace is, for a reader that has no request. */
export async function zoneOf(q: Queryable, workspaceId: WorkspaceId): Promise<string> {
  const [row] = await q
    .select({ timezone: users.timezone })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .limit(1)
  return row?.timezone ?? 'UTC'
}

/** Today in that zone. */
export const todayIn = async (q: Queryable, workspaceId: WorkspaceId, now: Date): Promise<string> =>
  dayIn(now, await zoneOf(q, workspaceId))
