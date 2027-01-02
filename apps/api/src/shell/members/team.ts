import type { UserId, WorkspaceId } from '@ctws/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import type { Tx } from '../../platform/db/client'
import { workspaceMembers } from '../auth/tables'

/** Those of them who are still in the workspace, and stay in it until the transaction ends. */
export async function stillIn(
  tx: Tx,
  workspaceId: WorkspaceId,
  ids: readonly UserId[],
): Promise<UserId[]> {
  if (ids.length === 0) return []
  const rows = await tx
    .select({ id: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        inArray(workspaceMembers.userId, [...ids]),
      ),
    )
    .for('key share')
  return rows.map((r) => r.id)
}
