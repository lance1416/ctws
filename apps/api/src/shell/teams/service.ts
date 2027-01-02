import {
  type ProjectColor,
  type Team,
  type TeamMember,
  type TeamRole,
  type UserId,
  workspaceId as workspaceIdSchema,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { lockDeletions } from '../../platform/db/locks'
import type { Actor } from '../../platform/db/scope'
import { NotFound } from '../../platform/errors'
import { NotAMemberError } from '../auth/errors'
import { isOpenTeam, teamsOf } from '../auth/membership'
import { nameForOthers, needName } from '../auth/profile'
import { HOME_FIRST, IS_HOME } from '../auth/service'
import { users, workspaceMembers, workspaces } from '../auth/tables'
import { lockTasksOf, sayPersonLeft } from '../members/left'
import { createInbox } from '../projects/service'
import { type Sender, trace } from '../trace/store'
import { OwnerStaysError } from './errors'

/*
 * Whatever changes who is in a team takes its locks in one order: the account, then the workspace,
 * then an invitation, then the membership. Only a registration makes its account after it holds the
 * link. A join shares the workspace with other joins; the end of a membership does not share it, so
 * it waits for a join of the same person, and sees it.
 *
 * The end of a membership takes two more. Before the workspace, that of the deletions: whatever
 * deletes, restores or reminds in the team has it too, and so writes no reminder of somebody who has
 * just left. Between the workspace and the membership, the tasks of the person; and once more after
 * the membership, for those given to them in the meantime.
 */

/**
 * Puts the person in the workspace, unless they are in it. The release before takes the oldest
 * membership for the person's own workspace, so this one is always later than that, whatever the
 * clock says.
 */
async function addMember(
  tx: Tx,
  { workspaceId, userId, role }: { workspaceId: WorkspaceId; userId: UserId; role: TeamRole },
  now: Date,
): Promise<void> {
  const [home] = await tx
    .select({ joinedAt: workspaceMembers.joinedAt })
    .from(workspaceMembers)
    .innerJoin(workspaces, IS_HOME)
    .where(eq(workspaceMembers.userId, userId))
    .orderBy(...HOME_FIRST)
    .limit(1)
  const joinedAt = new Date(Math.max(now.getTime(), home ? home.joinedAt.getTime() + 1 : 0))
  await tx
    .insert(workspaceMembers)
    .values({ workspaceId, userId, role, joinedAt })
    .onConflictDoNothing({ target: [workspaceMembers.workspaceId, workspaceMembers.userId] })
}

/**
 * Makes a team with its Inbox; who makes it is its owner, and needs a name. Sent again with the
 * `id` of one that is there, its answer lost, it answers with that one as it is now; an id of
 * anything but an open team of this owner is not found.
 */
export async function createTeam(
  tx: Tx,
  { by, from }: { by: UserId; from: Sender },
  input: { id?: WorkspaceId | undefined; name: string; color: ProjectColor },
): Promise<Team> {
  const now = from.at
  await needName(tx, by, undefined)
  const { id: workspaceId = newId(workspaceIdSchema), name, color } = input
  // Of two at once the second waits here until the first is done, and then sees its team.
  const made = await tx
    .insert(workspaces)
    .values({ id: workspaceId, kind: 'team', name, color, createdAt: now, movedAt: now })
    .onConflictDoNothing({ target: workspaces.id })
    .returning({ id: workspaces.id })
  if (made.length === 0) {
    const own = (await teamsOf(tx, by, true)).find((t) => t.id === workspaceId)
    if (own?.role !== 'owner') throw new NotFound('Team')
    return own
  }
  await addMember(tx, { workspaceId, userId: by, role: 'owner' }, now)
  await createInbox(tx, { workspaceId, now })
  await trace(tx, from, 'team_made', { userId: by, teamId: workspaceId })
  return { id: workspaceId, name, color, role: 'owner' }
}

/**
 * Makes the person a member, who needs a name; nothing changes for one who is in the team already.
 * Throws for a workspace that is not an open team.
 */
export async function join(tx: Tx, team: WorkspaceId, userId: UserId, now: Date): Promise<void> {
  await needName(tx, userId, undefined)
  const [open] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.id, team), isOpenTeam(true)))
    .for('share')
  if (!open) throw new NotFound('Team')
  await addMember(tx, { workspaceId: team, userId, role: 'member' }, now)
}

/**
 * Takes the person out of the team of `ctx`, and says whether they were in it; refused for its
 * owner. Who is not in it is out already. The database takes them off their tasks, and the history
 * of each says so.
 */
export async function endMembership(tx: Tx, ctx: Actor, userId: UserId): Promise<boolean> {
  const team = ctx.workspaceId
  await lockDeletions(tx, team)
  const [open] = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.id, team), isOpenTeam(true)))
    .for('no key update')
  // It was deleted while this waited, and is to come back as it was.
  if (!open) throw new NotAMemberError()
  const isThis = and(eq(workspaceMembers.workspaceId, team), eq(workspaceMembers.userId, userId))
  // Their tasks before the membership: whoever finishes a repeating one holds it, and then asks for
  // the membership, to give them the next. From here on they are given nothing, so the second read
  // has all. Whoever finishes a subtask holds it and then wants its parent: where both are theirs,
  // Postgres may end either of the two, and the callers run this one again.
  await lockTasksOf(tx, team, userId)
  const [member] = await tx
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(isThis)
    .for('update')
  if (member?.role === 'owner') throw new OwnerStaysError()
  await sayPersonLeft(tx, ctx, userId, await lockTasksOf(tx, team, userId))
  const { rowCount } = await tx.delete(workspaceMembers).where(isThis)
  return rowCount === 1
}

/** Changes the name or the colour of a team, for its owner. */
export async function updateTeam(
  db: Queryable,
  team: WorkspaceId,
  patch: { name?: string | undefined; color?: ProjectColor | undefined },
): Promise<Team> {
  const [row] = await db
    .update(workspaces)
    .set(patch)
    .where(and(eq(workspaces.id, team), isOpenTeam(true)))
    .returning({ name: workspaces.name, color: workspaces.color })
  if (!row) throw new NotAMemberError()
  // The database holds a team to a name and a colour.
  return { id: team, name: row.name!, color: row.color!, role: 'owner' }
}

/** The owner first, then in the order in which they joined. */
export async function membersOf(db: Queryable, team: WorkspaceId): Promise<TeamMember[]> {
  const rows = await db
    .select({
      id: users.id,
      givenName: users.givenName,
      middleName: users.middleName,
      familyName: users.familyName,
      avatarId: users.avatarId,
      timezone: users.timezone,
      role: workspaceMembers.role,
      joinedAt: workspaceMembers.joinedAt,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, team))
    .orderBy(
      sql`${workspaceMembers.role} = 'owner' desc`,
      asc(workspaceMembers.joinedAt),
      asc(users.id),
    )
  return rows.map(({ givenName, middleName, familyName, joinedAt, ...row }) => {
    const name = nameForOthers({ givenName, middleName, familyName })
    // Nobody gets in without one, and a name cannot be emptied.
    if (name === null) throw new Error(`The member ${row.id} of a team has no name`)
    return { ...row, name, joinedAt: joinedAt.toISOString() }
  })
}
