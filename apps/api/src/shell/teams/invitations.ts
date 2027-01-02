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
import { type Sender, trace } from '../trace/store'
import { join } from './service'
import { invitations } from './tables'

const LASTS_MS = 7 * DAY_MS

const NAME = {
  givenName: users.givenName,
  middleName: users.middleName,
  familyName: users.familyName,
}

export async function makeInvitation(
  db: Db,
  { workspaceId, by, from }: { workspaceId: WorkspaceId; by: UserId; from: Sender },
): Promise<{ id: InvitationId; token: string; expiresAt: string }> {
  const id = newId(invitationId)
  const token = newToken()
  const { at: createdAt } = from
  const expiresAt = new Date(createdAt.getTime() + LASTS_MS)
  await db.transaction(async (tx) => {
    await tx
      .insert(invitations)
      .values({ id, workspaceId, tokenHash: digest(token), madeById: by, createdAt, expiresAt })
    await trace(tx, from, 'invited', { userId: by, teamId: workspaceId })
  })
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

/** Neither used, nor withdrawn, nor over. */
const isLive = (now: Date) =>
  and(isNull(invitations.usedAt), isNull(invitations.withdrawnAt), gt(invitations.expiresAt, now))

/** One that was used is not found, so that nobody takes the person for shut out. */
export async function withdrawInvitation(
  db: Db,
  { workspaceId, by, from }: { workspaceId: WorkspaceId; by: UserId; from: Sender },
  id: InvitationId,
): Promise<void> {
  await db.transaction(async (tx) => {
    const withdrawn = await tx
      .update(invitations)
      .set({ withdrawnAt: from.at })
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
    await trace(tx, from, 'invitation_withdrawn', { userId: by, teamId: workspaceId })
  })
}

/**
 * Withdraws every open link of the team, and says how many: whoever was removed from it may hold
 * one more.
 */
export async function withdrawOpen(tx: Tx, workspaceId: WorkspaceId, now: Date): Promise<number> {
  const withdrawn = await tx
    .update(invitations)
    .set({ withdrawnAt: now })
    .where(and(eq(invitations.workspaceId, workspaceId), isLive(now)))
    .returning({ id: invitations.id })
  return withdrawn.length
}

const isOpen = (token: string, now: Date) =>
  and(eq(invitations.tokenHash, digest(token)), isLive(now))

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
 * else would use or withdraw it waits.
 */
async function holdInvitation(tx: Tx, token: string, now: Date): Promise<WorkspaceId> {
  const [team] = await openedBy(tx, token, now).for('share', { of: workspaces })
  const [link] = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(isOpen(token, now))
    .for('no key update')
  if (!team || !link) throw new LinkOverError()
  return team.workspaceId
}

/** Uses a link that is held, and puts the person in its team. */
async function enter(
  tx: Tx,
  { token, workspaceId }: { token: string; workspaceId: WorkspaceId },
  userId: UserId,
  from: Sender,
): Promise<void> {
  await tx
    .update(invitations)
    .set({ usedAt: from.at, usedById: userId })
    .where(eq(invitations.tokenHash, digest(token)))
  await join(tx, workspaceId, userId, from.at)
  await trace(tx, from, 'joined', { userId, teamId: workspaceId })
}

/** Makes an account a member by a link; for one who is in the team already, the link stays. */
export async function joinByInvitation(
  db: Db,
  userId: UserId,
  { token, yourName }: { token: string; yourName?: string | undefined },
  from: Sender,
): Promise<WorkspaceId> {
  const now = from.at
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
    if (member) return workspaceId
    await holdInvitation(tx, token, now)
    await enter(tx, { token, workspaceId }, userId, from)
    return workspaceId
  })
}

/** Makes an account and puts it in the team of a link, or does neither. */
export async function registerByInvitation(
  db: Db,
  { password, ...input }: { email: string; password: string; timezone: string },
  { token, name }: { token: string; name: string },
  from: Sender,
): Promise<{ userId: UserId; workspaceId: WorkspaceId; role: Role }> {
  const now = from.at
  const passwordHash = await hashPassword(password)
  return db.transaction(async (tx) => {
    // First of all, as an e-mail that is taken is told only to who has a link that works.
    const workspaceId = await holdInvitation(tx, token, now)
    const made = await addAccount(tx, { ...input, passwordHash }, { now, role: 'member' })
    await needName(tx, made.userId, name)
    await enter(tx, { token, workspaceId }, made.userId, from)
    return made
  })
}
