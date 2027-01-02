import type { UserId, WorkspaceId } from '@ctws/contracts'
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Queryable, Tx } from '../../platform/db/client'
import { workspaceMembers, workspaces } from '../auth/tables'

/** Whether a row is of a team, by its own `workspace_id`: one more column of a module's row. */
export const isTeamSql = (workspaceId: AnyPgColumn): SQL<boolean> =>
  sql<boolean>`(select w.kind = 'team' from workspaces w where w.id = ${workspaceId})`

/**
 * Everybody in the team: the owner first, then in the order in which they joined. Null for a
 * private workspace, which has nobody to choose from.
 */
export async function teamIds(q: Queryable, workspaceId: WorkspaceId): Promise<UserId[] | null> {
  const rows = await q
    .select({ id: workspaceMembers.userId })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaces.kind, 'team')))
    .orderBy(
      sql`${workspaceMembers.role} = 'owner' desc`,
      asc(workspaceMembers.joinedAt),
      asc(workspaceMembers.userId),
    )
  // A team always has its owner.
  return rows.length === 0 ? null : rows.map((r) => r.id)
}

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
