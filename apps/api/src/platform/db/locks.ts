import { sql } from 'drizzle-orm'
import type { Tx } from './client'

/**
 * The advisory lock keys the shell and more than one module take. Every key is in the 7_301_xxx
 * series so none collide; a module that alone takes a lock keeps its key beside that code.
 */
export const LOCKS = {
  firstUser: 7_301_001,
  adminSet: 7_301_002,
  messages: 7_301_004,
  deletions: 7_301_010,
  inUse: 7_301_012,
} as const

/** Holds a transaction-scoped advisory lock, optionally per `scope`, until the transaction ends. */
export async function lockFor(tx: Tx, key: number, scope?: string): Promise<void> {
  await tx.execute(
    scope === undefined
      ? sql`select pg_advisory_xact_lock(${key})`
      : sql`select pg_advisory_xact_lock(${key}, hashtext(${scope}))`,
  )
}

/**
 * Every command that changes messages, their parties or their threads takes this first, before
 * it locks any row. They reach the same rows from a message, a thread, an address, a person or
 * an organisation, and no order of row locks suits them all.
 */
export const lockMessages = (tx: Tx, workspaceId: string): Promise<void> =>
  lockFor(tx, LOCKS.messages, workspaceId)

/**
 * Every delete a person asks for, and every restore, takes this before any other lock. A restore
 * hands what it cannot put back to the copy of another delete, so the two must not run at once. The
 * delete of a team is in the list of its owner, so it takes that of his private workspace.
 */
export const lockDeletions = (tx: Tx, workspaceId: string): Promise<void> =>
  lockFor(tx, LOCKS.deletions, workspaceId)
