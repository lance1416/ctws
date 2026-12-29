import type { ObjectType } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { Tx } from '../../platform/db/client'
import { lockFor } from '../../platform/db/locks'
import { type Actor, scoped } from '../../platform/db/scope'
import { NotFound } from '../../platform/errors'
import { getTombstone } from '../tombstones'

/** Held by a create whose page named the thing, for that id. */
const MADE_LOCK = 7_301_008

type Made = PgTable & { id: AnyPgColumn; workspaceId: AnyPgColumn; deletedAt?: AnyPgColumn }

/**
 * Whether a create with this id has made its thing already: sent again, its answer lost, it
 * answers with what is there and makes no other. An id of something deleted, or of another
 * workspace, is not found, as any id this one cannot see; `entity` is what it is called then.
 */
export async function madeBefore(
  tx: Tx,
  { workspaceId }: Actor,
  table: Made,
  { type, id, entity }: { type: ObjectType; id: string | undefined; entity: string },
): Promise<boolean> {
  if (id === undefined) return false
  await lockFor(tx, MADE_LOCK, id)
  const [row] = await tx
    .select({ isOurs: sql<boolean>`${scoped(table, workspaceId)}` })
    .from(table)
    .where(eq(table.id, id))
  if (row?.isOurs) return true
  if (row || (await getTombstone(tx, workspaceId, { type, id }))) throw new NotFound(entity)
  return false
}
