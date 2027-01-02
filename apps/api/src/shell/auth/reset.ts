import { DAY_MS, type UserId } from '@ctws/contracts'
import { and, eq, gt, isNull } from 'drizzle-orm'
import type { Db, Queryable } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import { digest, newToken } from '../../platform/token'
import { LinkOverError } from './errors'
import { hashPassword } from './password'
import { passwordResets, sessions, users } from './tables'

/**
 * A link for the account to set a new password with, for 24 hours. It ends the one before: the
 * account's row is held, so that of two made at once one is left.
 */
export async function makeResetLink(
  db: Db,
  userId: UserId,
  { madeBy, now }: { madeBy: UserId; now: Date },
): Promise<{ token: string; expiresAt: Date }> {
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
  })
  return { token, expiresAt }
}

/** The account that a link works for. One query for all the reasons why it may not work. */
const accountOf = (db: Queryable, token: string, now: Date) =>
  db
    .select({ id: users.id })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .where(
      and(
        eq(passwordResets.tokenHash, digest(token)),
        isNull(passwordResets.usedAt),
        gt(passwordResets.expiresAt, now),
        isNull(users.disabledAt),
      ),
    )

/** Refuses a link that does not work, and uses none. */
export async function checkResetLink(db: Queryable, token: string, now: Date): Promise<void> {
  const [account] = await accountOf(db, token, now)
  if (!account) throw new LinkOverError()
}

/** Sets the new password and ends every session of the account, all or nothing. */
export async function resetPassword(
  db: Db,
  { token, password }: { token: string; password: string },
  now: Date,
): Promise<void> {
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
  })
}
