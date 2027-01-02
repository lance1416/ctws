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
import { createInbox } from '../projects/service'
import { EmailTakenError, RegistrationClosedError } from './errors'
import { hashPassword, verifyPassword } from './password'
import { users, workspaceMembers, workspaces } from './tables'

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
  { password, ...input }: { email: string; password: string; timezone: string },
  opts: { now: Date; explicitRole?: Role; onlyIfFirst?: boolean },
): Promise<NewAccount> {
  // Hashed before the "is registration open" check: one path, and the limits bound the cost.
  const passwordHash = await hashPassword(password)
  return db.transaction(async (tx) => {
    if (!opts.explicitRole) {
      // Two concurrent first registrations would both see an empty table without it.
      await lockFor(tx, LOCKS.firstUser)
      if (opts.onlyIfFirst) {
        const existing = await tx.select({ id: users.id }).from(users).limit(1)
        if (existing.length > 0) throw new RegistrationClosedError()
      }
    }
    return addAccount(tx, { ...input, passwordHash }, { now: opts.now, role: opts.explicitRole })
  })
}

type NewAccount = { userId: UserId; workspaceId: WorkspaceId; role: Role }

/** The rows of a new account. Without a `role` it is an admin if it is the first, else a member. */
export async function addAccount(
  tx: Tx,
  input: { email: string; passwordHash: string; timezone: string },
  { now, role }: { now: Date; role: Role | undefined },
): Promise<NewAccount> {
  const userId = newId(userIdSchema)
  const workspaceId = newId(workspaceIdSchema)
  const [user] = await tx
    .insert(users)
    .values({
      id: userId,
      ...input,
      createdAt: now,
      role: role ?? sql`case when not exists (select 1 from users) then 'admin' else 'member' end`,
    })
    // An error would put the address in the database's log. One made at the same time is waited for.
    .onConflictDoNothing({ target: users.email })
    .returning({ role: users.role })
  if (!user) throw new EmailTakenError()
  await tx.insert(workspaces).values({ id: workspaceId, createdAt: now, movedAt: now })
  await tx.insert(workspaceMembers).values({ workspaceId, userId, role: 'owner', joinedAt: now })
  await createInbox(tx, { workspaceId, now })
  return { userId, workspaceId, role: user.role }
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

/**
 * Whose account the e-mail is, and the hash that the password is right for; each null where there
 * is none.
 */
export async function authenticate(
  db: Queryable,
  email: string,
  password: string,
): Promise<{ userId: UserId | null; proven: { userId: UserId; passwordHash: string } | null }> {
  const [row] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email))
    .limit(1)
  if (!row) {
    await verifyPassword(await getDummyHash(), password)
    return { userId: null, proven: null }
  }
  const { id: userId, passwordHash } = row
  const isRight = await verifyPassword(passwordHash, password)
  return { userId, proven: isRight ? { userId, passwordHash } : null }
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
