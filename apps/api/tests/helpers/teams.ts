import { type UserId, WORKSPACE_HEADER, type WorkspaceId, workspaceId } from '@ctws/contracts'
import { and, eq } from 'drizzle-orm'
import { newId } from '../../src/platform/db/ids'
import { workspaceMembers, workspaces } from '../../src/shell/auth/tables'
import { createInbox } from '../../src/shell/projects/service'
import { ok } from './deletions'
import type { Harness } from './harness'

/** Before any account of a test, so that code which takes a person's first workspace is caught. */
const MADE_AT = new Date('2026-01-01T09:00:00Z')

const userOf = async (who: Harness) => (await ok<{ id: UserId }>(who, 'GET', '/auth/me')).id

/** A team made in the database, as no endpoint makes one yet. `owner` is its first member. */
export async function makeTeam(
  ctx: Harness,
  owner: Harness,
  name = 'Marsh Lane',
): Promise<WorkspaceId> {
  const team = newId(workspaceId)
  const userId = await userOf(owner)
  await ctx.db.transaction(async (tx) => {
    await tx.insert(workspaces).values({
      id: team,
      kind: 'team',
      name,
      color: 'teal',
      createdAt: MADE_AT,
      // The server does not start while a workspace has none.
      movedAt: MADE_AT,
    })
    await tx
      .insert(workspaceMembers)
      .values({ workspaceId: team, userId, role: 'owner', joinedAt: MADE_AT })
    await createInbox(tx, { workspaceId: team, now: MADE_AT })
  })
  return team
}

export async function addMember(
  ctx: Harness,
  team: WorkspaceId,
  who: Harness,
  role: 'owner' | 'member' = 'member',
): Promise<void> {
  const userId = await userOf(who)
  await ctx.db
    .insert(workspaceMembers)
    .values({ workspaceId: team, userId, role, joinedAt: MADE_AT })
}

export async function removeMember(ctx: Harness, team: WorkspaceId, who: Harness): Promise<void> {
  const userId = await userOf(who)
  await ctx.db
    .delete(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, team), eq(workspaceMembers.userId, userId)))
}

/** `ctx` with the header that names the team. */
export const inTeam = (ctx: Harness, team: WorkspaceId): Harness => ({
  ...ctx,
  authed: { ...ctx.authed, [WORKSPACE_HEADER]: team },
})
