import { type UserId, WORKSPACE_HEADER, type WorkspaceId, workspaceId } from '@ctws/contracts'
import { and, eq, sql } from 'drizzle-orm'
import { newId } from '../../src/platform/db/ids'
import { workspaceMembers, workspaces } from '../../src/shell/auth/tables'
import { createInbox } from '../../src/shell/projects/service'
import { ok } from './deletions'
import type { Harness } from './harness'

/** Before any account of a test, so that code which takes a person's first workspace is caught. */
const MADE_AT = new Date('2026-01-01T09:00:00Z')

const userOf = async (who: Harness) => (await ok<{ id: UserId }>(who, 'GET', '/auth/me')).id

/** The same, and the account has a name, as everybody in a team has. */
async function namedUser(who: Harness): Promise<UserId> {
  const me = await ok<{ id: UserId; name: string | null }>(who, 'GET', '/auth/me')
  if (me.name === null) await ok(who, 'PATCH', '/auth/me', { givenName: 'Sam' })
  return me.id
}

/**
 * A team made in the database, since it is older than the private workspace of its owner, which no
 * endpoint makes. `owner` is its first member.
 */
export async function makeTeam(
  ctx: Harness,
  owner: Harness,
  name = 'Marsh Lane',
): Promise<WorkspaceId> {
  const team = newId(workspaceId)
  const userId = await namedUser(owner)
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
  const userId = await namedUser(who)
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

/**
 * The accounts that do not have one private workspace with them alone in it, and the private
 * workspaces that are nobody's. The database does not hold an account to one, so a test does.
 */
export async function wrongHomes(ctx: Pick<Harness, 'db'>): Promise<unknown[]> {
  const { rows } = await ctx.db.execute(sql`
    with homes as (
      select w.id, count(m.user_id)::int as members, min(m.user_id::text) as person
      from workspaces w left join workspace_members m on m.workspace_id = w.id
      where w.kind = 'private' group by w.id
    )
    select u.id as person, h.id as home, h.members
    from users u full join homes h on h.person = u.id::text
    where u.id is null or h.id is null or h.members <> 1
      or (select count(*) from homes o where o.person = h.person) <> 1`)
  return rows
}
