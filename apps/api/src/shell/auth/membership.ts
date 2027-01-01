import type { TeamRole, UserId, WorkspaceId, WorkspaceKind } from '@ctws/contracts'
import { and, eq } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import { workspaceMembers, workspaces } from './tables'

export type Membership = { workspaceId: WorkspaceId; kind: WorkspaceKind; role: TeamRole }

/** What the person is in the workspace; null when not in it, or when there is no such one. */
export async function membershipOf(
  q: Queryable,
  userId: UserId,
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
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.workspaceId, workspaceId)))
  return row ?? null
}

/** The person's own workspace, which registration made with the account. */
export async function privateWorkspaceOf(q: Queryable, userId: UserId): Promise<WorkspaceId> {
  const [row] = await q
    .select({ id: workspaces.id })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), eq(workspaces.kind, 'private')))
  return row!.id
}
