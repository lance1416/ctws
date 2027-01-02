import {
  DAY_MS,
  type Invitation,
  type InvitationId,
  invitationId,
  type InvitationLook,
  type Role,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, desc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { NotFound } from '../../platform/errors'
import { digest, newToken } from '../../platform/token'
import { LinkOverError } from '../auth/errors'
import { hashPassword } from '../auth/password'
import { nameForOthers, needName } from '../auth/profile'
import { addAccount } from '../auth/service'
import { users, workspaceMembers, workspaces } from '../auth/tables'
import { join } from './service'
import { invitations } from './tables'

const LASTS_MS = 7 * DAY_MS

const NAME = {
  givenName: users.givenName,
  middleName: users.middleName,
  familyName: users.familyName,
}

export async function makeInvitation(
  db: Queryable,
  { workspaceId, by, now }: { workspaceId: WorkspaceId; by: UserId; now: Date },
): Promise<{ id: InvitationId; token: string; expiresAt: string }> {
  const id = newId(invitationId)
  const token = newToken()
  const expiresAt = new Date(now.getTime() + LASTS_MS)
  await db
    .insert(invitations)
    .values({ id, workspaceId, tokenHash: digest(token), madeById: by, createdAt: now, expiresAt })
  return { id, token, expiresAt: expiresAt.toISOString() }
}

/** Those that are open and those that were used, the newest first. */
export async function invitationsOf(
  db: Queryable,
  workspaceId: WorkspaceId,
  now: Date,
): Promise<Invitation[]> {
  const rows = await db
    .select({
      id: invitations.id,
      madeAt: invitations.createdAt,
      expiresAt: invitations.expiresAt,
      ...NAME,
    })
    .from(invitations)
    .leftJoin(users, eq(users.id, invitations.usedById))
    .where(
      and(
        eq(invitations.workspaceId, workspaceId),
        isNull(invitations.withdrawnAt),
        or(isNotNull(invitations.usedAt), gt(invitations.expiresAt, now)),
      ),
    )
    .orderBy(desc(invitations.createdAt), desc(invitations.id))
  return rows.map(({ id, madeAt, expiresAt, ...name }) => ({
    id,
    madeAt: madeAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    usedBy: nameForOthers(name),
  }))
}

/** One that was used is not found, so that nobody takes the person for shut out. */
export async function withdrawInvitation(
  db: Queryable,
  workspaceId: WorkspaceId,
  id: InvitationId,
  now: Date,
): Promise<void> {
  const withdrawn = await db
    .update(invitations)
    .set({ withdrawnAt: now })
    .where(
      and(
        eq(invitations.id, id),
        eq(invitations.workspaceId, workspaceId),
        isNull(invitations.usedAt),
        isNull(invitations.withdrawnAt),
      ),
    )
    .returning({ id: invitations.id })
  if (withdrawn.length === 0) throw new NotFound('Invitation')
}

const isOpen = (token: string, now: Date) =>
  and(
    eq(invitations.tokenHash, digest(token)),
    isNull(invitations.usedAt),
    isNull(invitations.withdrawnAt),
    gt(invitations.expiresAt, now),
  )

/** What a link opens. One query for all the reasons why it may not work. */
const openedBy = (db: Queryable, token: string, now: Date) =>
  db
    .select({
      workspaceId: workspaces.id,
      team: workspaces.name,
      color: workspaces.color,
      expiresAt: invitations.expiresAt,
      ...NAME,
    })
    .from(invitations)
    .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
    // Who made it. Nobody gets in by the word of an account that is disabled.
    .innerJoin(users, eq(users.id, invitations.madeById))
    .where(
      and(
        isOpen(token, now),
        eq(workspaces.kind, 'team'),
        isNull(workspaces.deletedUntil),
        isNull(users.disabledAt),
      ),
    )

export async function lookAt(db: Queryable, token: string, now: Date): Promise<InvitationLook> {
  const [found] = await openedBy(db, token, now)
  if (!found) throw new LinkOverError()
  const { team, color, expiresAt, workspaceId: _, ...name } = found
  return {
    // The database holds a team to a name and a colour, and its owner needed a name to make it.
    team: team!,
    color: color!,
    invitedBy: nameForOthers(name)!,
    expiresAt: expiresAt.toISOString(),
  }
}

/**
 * The team that a link opens, held open until the transaction ends, and the link with it: whoever
 * else would use or withdraw it waits. Null when it does not work.
 */
async function holdInvitation(tx: Tx, token: string, now: Date): Promise<WorkspaceId | null> {
  const [team] = await openedBy(tx, token, now).for('share', { of: workspaces })
  const [link] = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(isOpen(token, now))
    .for('no key update')
  return team && link ? team.workspaceId : null
}

/**
 * Locks the row and uses it; null when it is used, over, withdrawn or never was, or its team is not
 * open.
 */
async function useInvitation(
  tx: Tx,
  token: string,
  by: UserId,
  now: Date,
): Promise<WorkspaceId | null> {
  const workspaceId = await holdInvitation(tx, token, now)
  if (!workspaceId) return null
  await tx
    .update(invitations)
    .set({ usedAt: now, usedById: by })
    .where(eq(invitations.tokenHash, digest(token)))
  return workspaceId
}

async function enter(tx: Tx, token: string, userId: UserId, now: Date): Promise<WorkspaceId> {
  const workspaceId = await useInvitation(tx, token, userId, now)
  if (!workspaceId) throw new LinkOverError()
  await join(tx, workspaceId, userId, now)
  return workspaceId
}

/** Makes an account a member by a link; for one who is in the team already, the link stays. */
export async function joinByInvitation(
  db: Db,
  userId: UserId,
  { token, yourName }: { token: string; yourName?: string | undefined },
  now: Date,
): Promise<WorkspaceId> {
  return db.transaction(async (tx) => {
    // Before the name is asked for: nobody should give one for nothing.
    const [found] = await openedBy(tx, token, now)
    if (!found) throw new LinkOverError()
    // Holds the account, so that of two links at once the second finds the person in the team.
    await needName(tx, userId, yourName)
    const { workspaceId } = found
    const [member] = await tx
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      )
    return member ? workspaceId : enter(tx, token, userId, now)
  })
}

/** Makes an account and puts it in the team of a link, or does neither. */
export async function registerByInvitation(
  db: Db,
  input: { email: string; password: string; timezone: string },
  { token, name }: { token: string; name: string },
  now: Date,
): Promise<{ userId: UserId; workspaceId: WorkspaceId; role: Role }> {
  const passwordHash = await hashPassword(input.password)
  return db.transaction(async (tx) => {
    // First of all, as an e-mail that is taken is told only to who has a link that works.
    if (!(await holdInvitation(tx, token, now))) throw new LinkOverError()
    const made = await addAccount(tx, { ...input, passwordHash }, { now, role: 'member' })
    await needName(tx, made.userId, name)
    await enter(tx, token, made.userId, now)
    return made
  })
}
