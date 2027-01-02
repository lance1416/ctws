import { DAY_MS, type UserId } from '@ctws/contracts'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { digest, newToken } from '../../platform/token'
import { type Sender, trace } from '../trace/store'
import { LinkOverError } from './errors'
import { hashPassword, verifyPassword } from './password'
import { revokeOtherSessions } from './session'
import { passwordResets, sessions, users } from './tables'

/**
 * A link for the account to set a new password with, for 24 hours. It ends the one before: the
 * account's row is held, so that of two made at once one is left.
 */
export async function makeResetLink(
  db: Db,
  userId: UserId,
  { madeBy, from }: { madeBy: UserId; from: Sender },
): Promise<{ token: string; expiresAt: Date }> {
  const now = from.at
  const token = newToken()
  const expiresAt = new Date(now.getTime() + DAY_MS)
  await db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for('no key update')
    if (!user) throw new NotFound('User')
    await tx.delete(passwordResets).where(eq(passwordResets.userId, userId))
    await tx
      .insert(passwordResets)
      .values({ tokenHash: digest(token), userId, madeById: madeBy, createdAt: now, expiresAt })
    await trace(tx, from, 'reset_link_made', { userId: madeBy, aboutId: userId })
  })
  return { token, expiresAt }
}

const maker = alias(users, 'maker')

/**
 * The account that a link works for. One query for all the reasons why it may not work. Its maker
 * must still be an admin: he may have been one only while his request was on its way.
 */
const accountOf = (db: Queryable, token: string, now: Date) =>
  db
    .select({ id: users.id })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .innerJoin(maker, eq(maker.id, passwordResets.madeById))
    .where(
      and(
        eq(passwordResets.tokenHash, digest(token)),
        isNull(passwordResets.usedAt),
        gt(passwordResets.expiresAt, now),
        isNull(users.disabledAt),
        isNull(maker.disabledAt),
        eq(maker.role, 'admin'),
      ),
    )

/** Ends the unused links for an account, as where its password is changed. */
export async function endLinksFor(tx: Tx, userId: UserId): Promise<void> {
  await tx
    .delete(passwordResets)
    .where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)))
}

/**
 * Ends the unused links that an account made, for whomever. Whoever had its session could have
 * made them, and nothing lists them.
 */
export async function endLinksBy(tx: Tx, userId: UserId): Promise<void> {
  await tx
    .delete(passwordResets)
    .where(and(eq(passwordResets.madeById, userId), isNull(passwordResets.usedAt)))
}

/** Refuses a link that does not work, and uses none. */
export async function checkResetLink(db: Queryable, token: string, now: Date): Promise<void> {
  const [account] = await accountOf(db, token, now)
  if (!account) throw new LinkOverError()
}

/** Sets the new password, and ends every session of the account and the links that it made. */
export async function resetPassword(
  db: Db,
  { token, password }: { token: string; password: string },
  from: Sender,
): Promise<void> {
  const now = from.at
  // Hashed before the link is looked at, so that a refusal takes as long as a reset does.
  const passwordHash = await hashPassword(password)
  await db.transaction(async (tx) => {
    // The account first, as where a link is made; that the link still works is read after the wait.
    const [account] = await accountOf(tx, token, now).for('no key update', { of: users })
    if (!account) throw new LinkOverError()
    const used = await tx
      .update(passwordResets)
      .set({ usedAt: now })
      .where(and(eq(passwordResets.tokenHash, digest(token)), isNull(passwordResets.usedAt)))
      .returning({ userId: passwordResets.userId })
    if (used.length === 0) throw new LinkOverError()
    await tx
      .update(users)
      .set({ passwordHash, passwordChangedAt: now })
      .where(eq(users.id, account.id))
    await tx.delete(sessions).where(eq(sessions.userId, account.id))
    await endLinksBy(tx, account.id)
    await trace(tx, from, 'password_reset', { userId: account.id })
  })
}

/**
 * A new password, given the current one; false, and nothing changed, when that is not it, or is
 * not any more once it was checked. Whoever is signed in elsewhere with the old one is signed out,
 * and `session` stays; the links for the account, and those that it made, end.
 */
export async function changePassword(
  db: Db,
  userId: UserId,
  { current, next }: { current: string; next: string },
  { session, from }: { session: string; from: Sender },
): Promise<boolean> {
  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
  if (!row || !(await verifyPassword(row.passwordHash, current))) return false
  const passwordHash = await hashPassword(next)
  return db.transaction(async (tx) => {
    const changed = await tx
      .update(users)
      .set({ passwordHash, passwordChangedAt: from.at })
      .where(and(eq(users.id, userId), eq(users.passwordHash, row.passwordHash)))
      .returning({ id: users.id })
    if (changed.length === 0) return false
    await revokeOtherSessions(tx, userId, session)
    await endLinksFor(tx, userId)
    await endLinksBy(tx, userId)
    await trace(tx, from, 'password_changed', { userId })
    return true
  })
}
