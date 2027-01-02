import { DAY_MS, type UserId } from '@ctws/contracts'
import { and, eq, gt, isNull, lt, ne } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'
import type { Db, Queryable } from '../../platform/db/client'
import { digest, newToken } from '../../platform/token'
import { type Account, ACCOUNT, atHome, HOME_FIRST, IS_HOME } from './service'
import { sessions, users, workspaceMembers, workspaces } from './tables'

/** A live session is written back at most this often, not on every request. */
const TOUCH_AFTER_MS = 3_600_000

/** How long a session lives unused, and the instant it is asked at. */
type Window = { ttlDays: number; now: Date }

export async function createSession(
  db: Queryable,
  userId: UserId,
  { ttlDays, now }: Window,
): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken()
  const expiresAt = new Date(now.getTime() + ttlDays * DAY_MS)
  // The user's expired sessions are swept here, the one moment they are certainly writing.
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)))
  await db.insert(sessions).values({
    id: uuidv4(),
    userId,
    tokenHash: digest(token),
    expiresAt,
    createdAt: now,
    lastSeenAt: now,
  })
  return { token, expiresAt }
}

/**
 * A session for who gave the password that `passwordHash` is of; null when another was set since, or
 * the account was disabled. Its row is held, so that whoever does either waits, and then ends this
 * session too.
 */
export function createSessionIfUnchanged(
  db: Db,
  { userId, passwordHash }: { userId: UserId; passwordHash: string },
  window: Window,
): Promise<{ token: string; expiresAt: Date } | null> {
  return db.transaction(async (tx) => {
    const unchanged = and(
      eq(users.id, userId),
      eq(users.passwordHash, passwordHash),
      isNull(users.disabledAt),
    )
    const [user] = await tx.select({ id: users.id }).from(users).where(unchanged).for('share')
    return user ? createSession(tx, userId, window) : null
  })
}

/**
 * The enabled account behind a cookie's live session, in its private workspace. One read, made on
 * every request so disabling or demoting an account applies at once. The expiry slides: it is an
 * idle window, renewed by use, and `renewedUntil` is the new expiry for the cookie when this read
 * renewed it. Any cookie value hashes to well-formed hex, so none needs checking first.
 */
export async function findSessionAccount(
  db: Queryable,
  token: string,
  { ttlDays, now }: Window,
): Promise<{ account: Account; renewedUntil: Date | null } | null> {
  const hash = digest(token)
  const [found] = await db
    .select({ account: ACCOUNT, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
    .innerJoin(workspaces, IS_HOME)
    .where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, now), isNull(users.disabledAt)))
    .orderBy(...HOME_FIRST)
    .limit(1)
  if (!found) return null
  const account = atHome(found.account)
  if (now.getTime() - found.lastSeenAt.getTime() < TOUCH_AFTER_MS) {
    return { account, renewedUntil: null }
  }
  const expiresAt = new Date(now.getTime() + ttlDays * DAY_MS)
  await db.update(sessions).set({ lastSeenAt: now, expiresAt }).where(eq(sessions.tokenHash, hash))
  return { account, renewedUntil: expiresAt }
}

/** Ends a session, and says whose it was; null when there was none. */
export async function revokeSession(db: Queryable, token: string): Promise<UserId | null> {
  const [ended] = await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, digest(token)))
    .returning({ userId: sessions.userId })
  return ended?.userId ?? null
}

/** Ends every session of the account but the one `keep` is the token of. */
export async function revokeOtherSessions(
  db: Queryable,
  userId: UserId,
  keep: string,
): Promise<void> {
  await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, digest(keep))))
}
