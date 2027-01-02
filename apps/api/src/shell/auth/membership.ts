import type { TeamRole, WorkspaceId, WorkspaceKind } from '@ctws/contracts'
import { and, eq } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import type { Account } from './service'
import { workspaceMembers, workspaces } from './tables'

export type Membership = { workspaceId: WorkspaceId; kind: WorkspaceKind; role: TeamRole }

/**
 * What the person is in the workspace; null when not in it, or when there is no such one. A private
 * one is its owner's alone: a row that says someone else is in it is wrong, and opens nothing.
 */
export async function membershipOf(
  q: Queryable,
  person: Pick<Account, 'id' | 'homeId'>,
  workspaceId: WorkspaceId,
): Promise<Membership | null> {
  const [row] = await q
    .select({
      workspaceId: workspaceMembers.workspaceId,
      kind: workspaces.kind,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(
      and(eq(workspaceMembers.userId, person.id), eq(workspaceMembers.workspaceId, workspaceId)),
    )
  if (!row || (row.kind === 'private' && row.workspaceId !== person.homeId)) return null
  return row
}
