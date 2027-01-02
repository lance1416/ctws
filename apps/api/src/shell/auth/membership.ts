import type { Team, TeamRole, UserId, WorkspaceId, WorkspaceKind } from '@ctws/contracts'
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import type { Account } from './service'
import { workspaceMembers, workspaces } from './tables'

export type Membership = { workspaceId: WorkspaceId; kind: WorkspaceKind; role: TeamRole }

/**
 * A team that lets anyone in: not one that is deleted, and none while the server has teams turned
 * off. Whatever reads a membership asks this, so that a closed team is the same as one that never
 * was.
 */
export const isOpenTeam = (teamsOn: boolean) =>
  and(
    eq(workspaces.kind, 'team'),
    isNull(workspaces.deletedUntil),
    teamsOn ? undefined : sql`false`,
  )

/**
 * What the person is in the workspace; null when not in it, when it is a team that is closed, or
 * when there is no such one. A private one is its owner's alone: a row that says someone else is
 * in it is wrong, and opens nothing.
 */
export async function membershipOf(
  q: Queryable,
  person: Pick<Account, 'id' | 'homeId'>,
  workspaceId: WorkspaceId,
  teamsOn: boolean,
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
      and(
        eq(workspaceMembers.userId, person.id),
        eq(workspaceMembers.workspaceId, workspaceId),
        or(eq(workspaces.kind, 'private'), isOpenTeam(teamsOn)),
      ),
    )
  if (!row || (row.kind === 'private' && row.workspaceId !== person.homeId)) return null
  return row
}

/** The teams of a person, in the order in which they joined them. */
export async function teamsOf(q: Queryable, userId: UserId, teamsOn: boolean): Promise<Team[]> {
  const rows = await q
    .select({
      id: workspaces.id,
      name: workspaces.name,
      color: workspaces.color,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), isOpenTeam(teamsOn)))
    .orderBy(asc(workspaceMembers.joinedAt), asc(workspaces.id))
  // The database holds a team to a name and a colour.
  return rows.map((row) => ({ ...row, name: row.name!, color: row.color! }))
}
