import {
  type Role,
  type TeamRole,
  type Theme,
  type UserId,
  type WorkspaceId,
  userId as userIdSchema,
  workspaceId as workspaceIdSchema,
} from '@ctws/contracts'
import { newId } from '../../platform/db/ids'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { LOCKS, lockFor } from '../../platform/db/locks'
import { isUniqueViolation } from '../../platform/db/sql'
import { createInbox } from '../projects/service'
import { EmailTakenError, RegistrationClosedError } from './errors'
import { hashPassword, verifyPassword } from './password'
import { passwordResets, users, workspaceMembers, workspaces } from './tables'

/** Whether `register` would take a new account now: always when open, the first one when closed. */
export async function registrationOpen(db: Queryable, mode: 'open' | 'closed'): Promise<boolean> {
  if (mode === 'open') return true
  const existing = await db.select({ id: users.id }).from(users).limit(1)
  return existing.length === 0
}

/**
 * Creates a user with their own workspace and inbox. Without `explicitRole` the first user ever
 * becomes admin and everyone else member; `onlyIfFirst` refuses unless there are no users yet,
 * which is how a closed instance still takes its first account.
 */
export async function registerUser(
  db: Db,
  input: { email: string; password: string; timezone: string },
  opts: { now: Date; explicitRole?: Role; onlyIfFirst?: boolean },
): Promise<{ userId: UserId; workspaceId: WorkspaceId; role: Role }> {
  const userId = newId(userIdSchema)
  const workspaceId = newId(workspaceIdSchema)
  // Hashed before the "is registration open" check: one path, and the limits bound the cost.
  const passwordHash = await hashPassword(input.password)

  try {
    return await db.transaction(async (tx) => {
      if (!opts.explicitRole) {
        // Two concurrent first registrations would both see an empty table without it.
        await lockFor(tx, LOCKS.firstUser)
        if (opts.onlyIfFirst) {
          const existing = await tx.select({ id: users.id }).from(users).limit(1)
          if (existing.length > 0) throw new RegistrationClosedError()
        }
      }
      const [user] = await tx
        .insert(users)
        .values({
          id: userId,
          email: input.email,
          passwordHash,
          timezone: input.timezone,
          createdAt: opts.now,
          role:
            opts.explicitRole ??
            sql`case when not exists (select 1 from users) then 'admin' else 'member' end`,
        })
        .returning({ role: users.role })
      await tx
        .insert(workspaces)
        .values({ id: workspaceId, createdAt: opts.now, movedAt: opts.now })
      await tx
        .insert(workspaceMembers)
        .values({ workspaceId, userId, role: 'owner', joinedAt: opts.now })
      await createInbox(tx, { workspaceId, now: opts.now })
      return { userId, workspaceId, role: user!.role }
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new EmailTakenError()
    throw error
  }
}

/**
 * A hash to verify against when the email is unknown, so that path costs one argon2 verify like a
 * wrong password does. Lazy, and warmed by `buildApp` before the server listens.
 */
let dummyHash: Promise<string> | undefined
const getDummyHash = (): Promise<string> =>
  (dummyHash ??= hashPassword('unused-dummy-password-for-timing-equalisation'))

export async function warmDummyHash(): Promise<void> {
  await getDummyHash()
}

export async function authenticate(
  db: Queryable,
  email: string,
  password: string,
): Promise<{ userId: UserId; passwordHash: string } | null> {
  const [row] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email))
    .limit(1)
  if (!row) {
    await verifyPassword(await getDummyHash(), password)
    return null
  }
  const { id: userId, passwordHash } = row
  return (await verifyPassword(passwordHash, password)) ? { userId, passwordHash } : null
}

/** An account as a request acts for it: who, in which workspace, with which roles. */
export type Account = {
  id: UserId
  email: string
  timezone: string
  /** The role in the instance. */
  role: Role
  /** The one this request is for. */
  workspaceId: WorkspaceId
  /** The person's own, whatever this request is for. */
  homeId: WorkspaceId
  /** What the person is in the workspace of this request. */
  teamRole: TeamRole
}

/** An account's columns, named so the password hash cannot reach a response. */
export const ACCOUNT = {
  id: users.id,
  email: users.email,
  timezone: users.timezone,
  role: users.role,
  homeId: workspaces.id,
}

/** What makes a workspace a person's private one: that they own it, not that a row puts them in it. */
export const IS_HOME = and(
  eq(workspaces.id, workspaceMembers.workspaceId),
  eq(workspaces.kind, 'private'),
  eq(workspaceMembers.role, 'owner'),
)

/**
 * Registration makes one private workspace, and the database does not hold an account to one.
 * Should there be more, every read takes the same.
 */
export const HOME_FIRST = [asc(workspaceMembers.joinedAt), asc(workspaceMembers.workspaceId)]

/** The account in its private workspace, whose one member owns it. */
export const atHome = (found: Omit<Account, 'workspaceId' | 'teamRole'>): Account => ({
  ...found,
  workspaceId: found.homeId,
  teamRole: 'owner',
})

/** An enabled account, or null for a disabled one and for one with no private workspace. */
export async function loadAccount(db: Queryable, userId: UserId): Promise<Account | null> {
  const [found] = await db
    .select(ACCOUNT)
    .from(users)
    .innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id))
    .innerJoin(workspaces, IS_HOME)
    .where(and(eq(users.id, userId), isNull(users.disabledAt)))
    .orderBy(...HOME_FIRST)
    .limit(1)
  return found ? atHome(found) : null
}

/** The account's zone, from now on the one every day boundary is decided in. */
export async function setTimezone(db: Queryable, userId: UserId, timezone: string): Promise<void> {
  await db.update(users).set({ timezone }).where(eq(users.id, userId))
}

/**
 * What the account chose for how it works: its theme, single keys, vim's keys, and
 * how a note is laid out.
 */
export type Choices = {
  theme: Theme | null
  wrapUpAt: string | null
  singleKeyShortcuts: boolean
  vimKeys: boolean
  outlineShown: boolean
  readableLines: boolean
  sourceView: boolean
}

const UNCHOSEN: Choices = {
  theme: null,
  wrapUpAt: '18:00',
  singleKeyShortcuts: true,
  vimKeys: false,
  outlineShown: true,
  readableLines: false,
  sourceView: false,
}

export async function choicesOf(db: Queryable, userId: UserId): Promise<Choices> {
  const [row] = await db
    .select({
      theme: users.theme,
      wrapUpAt: users.wrapUpAt,
      singleKeyShortcuts: users.singleKeyShortcuts,
      vimKeys: users.vimKeys,
      outlineShown: users.outlineShown,
      readableLines: users.readableLines,
      sourceView: users.sourceView,
    })
    .from(users)
    .where(eq(users.id, userId))
  return row ?? UNCHOSEN
}

export async function setChoices(
  db: Queryable,
  userId: UserId,
  choices: { [K in keyof Choices]?: Choices[K] | undefined },
): Promise<void> {
  const set = Object.fromEntries(Object.entries(choices).filter(([, v]) => v !== undefined))
  if (Object.keys(set).length > 0) await db.update(users).set(set).where(eq(users.id, userId))
}

/** When the password was last changed here, or null for the one set at sign-up. */
export async function passwordChangedAt(db: Queryable, userId: UserId): Promise<Date | null> {
  const [row] = await db
    .select({ at: users.passwordChangedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  return row?.at ?? null
}

/**
 * A new password, given the current one; false, and nothing changed, when that is not it, or is
 * not any more once it was checked. A link to set another ends with it.
 */
export async function changePassword(
  tx: Tx,
  userId: UserId,
  { current, next }: { current: string; next: string },
  now: Date,
): Promise<boolean> {
  const [row] = await tx
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  if (!row || !(await verifyPassword(row.passwordHash, current))) return false
  const changed = await tx
    .update(users)
    .set({ passwordHash: await hashPassword(next), passwordChangedAt: now })
    .where(and(eq(users.id, userId), eq(users.passwordHash, row.passwordHash)))
    .returning({ id: users.id })
  if (changed.length === 0) return false
  await tx.delete(passwordResets).where(eq(passwordResets.userId, userId))
  return true
}
