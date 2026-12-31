import {
  type DeletedKind,
  type DeletionId,
  OBJECT_TYPES,
  type ObjectType,
  type RestoredResponse,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db, Tx } from '../../platform/db/client'
import { lockDeletions } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { NotFound } from '../../platform/errors'
import { zoneOf } from '../auth/zone'
import { DeletedAgainError, IsBackError, RestoreExpiredError, TooOldError } from './errors'
import { forget } from './forget'
import { keptSchema, rowsIn, type Kept } from './kept'
import type { Restorable, Told } from './kinds'
import { partLinks } from './links'
import { mentionAgain } from './mentions'
import { changeBack, putBack } from './rows'
import { type DeletionRow, deletions } from './tables'
import { type End, keyOf } from './things'
import { upgraded } from './upgrades'

export type Restorables = ReadonlyMap<DeletedKind, Restorable>

async function lockEntry(tx: Tx, workspaceId: WorkspaceId, id: DeletionId): Promise<DeletionRow> {
  await lockDeletions(tx, workspaceId)
  const [row] = await tx
    .select()
    .from(deletions)
    .where(within(scoped(deletions, workspaceId), eq(deletions.id, id)))
    .for('update')
  if (!row) throw new NotFound('Deleted thing')
  return row
}

const isOver = (row: DeletionRow, now: Date) => row.until < now || row.kept === null

/**
 * An entry that was brought back, whose thing is not there: it was deleted again. Says so where
 * that newer entry can still be used, and else what is true of it.
 */
async function refuseAsNewer(tx: Tx, { workspaceId, now }: Actor, row: DeletionRow) {
  const [newer] = await tx
    .select()
    .from(deletions)
    .where(
      within(
        scoped(deletions, workspaceId),
        eq(deletions.objectType, row.objectType),
        eq(deletions.objectId, row.objectId),
        sql`${deletions.restoredAt} is null`,
      ),
    )
    .orderBy(sql`${deletions.wentAt} desc`)
    .limit(1)
  if (!newer) throw new NotFound('Deleted thing')
  throw isOver(newer, now) ? new RestoreExpiredError() : new DeletedAgainError()
}

/** The things an entry took: those whose tombstones say so. */
async function thingsOf(tx: Tx, row: DeletionRow): Promise<End[]> {
  return rowsOf(
    await tx.execute(sql`
      select object_type as type, object_id::text as id from tombstones
      where deletion_id = ${row.id}`),
    z.object({ type: z.enum(OBJECT_TYPES), id: z.string() }),
  )
}

const isThing = (type: DeletedKind): type is ObjectType =>
  (OBJECT_TYPES as readonly string[]).includes(type)

function readKept(row: DeletionRow): Kept {
  const read = keptSchema.safeParse(row.kept)
  if (!read.success) throw new TooOldError()
  return upgraded(read.data)
}

/**
 * Brings back what one delete took, in one transaction: its rows as they were, what it changed in
 * others where nobody has changed that since, its links, and its mentions as the texts are now.
 * What cannot be as it was is said in the answer.
 */
export async function restoreDeletion(
  db: Db,
  ctx: Actor,
  kinds: Restorables,
  id: DeletionId,
): Promise<RestoredResponse> {
  const { workspaceId, now } = ctx
  return db.transaction(async (tx) => {
    const row = await lockEntry(tx, workspaceId, id)
    const kind = kinds.get(row.objectType)
    if (!kind) throw new NotFound('Deleted thing')
    const answer = async (told: Told, missingConnections: number): Promise<RestoredResponse> => {
      const present = await kind.present(tx, workspaceId, row.objectId)
      if (!present) throw new Error(`${row.objectType} is not there after its restore`)
      return {
        type: row.objectType,
        objectId: row.objectId,
        ...present,
        meeting: row.facts?.meeting ?? null,
        elsewhere: null,
        renamedFrom: null,
        repeatsNoMore: false,
        seriesStays: false,
        leftElsewhere: 0,
        ...told,
        missingConnections,
      }
    }
    if (row.restoredAt) {
      if (!(await kind.present(tx, workspaceId, row.objectId))) await refuseAsNewer(tx, ctx, row)
      return answer({}, 0)
    }
    if (isOver(row, now)) throw new RestoreExpiredError()

    await kind.lock?.(tx, workspaceId)
    const kept = readKept(row)
    const what = {
      id: row.objectId,
      kept,
      zone: await zoneOf(tx, workspaceId),
    }
    const things = await thingsOf(tx, row)
    const ours = new Set(things.map(keyOf))
    if (isThing(row.objectType)) ours.add(keyOf({ type: row.objectType, id: row.objectId }))

    const placed = await kind.place?.(tx, ctx, what)
    const missing = await partLinks(tx, ctx, kept, ours, kind.links)
    // Those by mention are read again below, from the texts of now.
    const links = rowsIn(kept.rows, 'relations')
    for (const group of kept.rows) {
      const rows =
        group.table === 'relations' ? group.rows.filter((r) => r.origin !== 'mention') : group.rows
      await putBack(tx, { ...group, rows })
    }
    await tx.execute(sql`delete from tombstones where deletion_id = ${row.id}`)
    const back = await changeBack(tx, ctx, kept.changed)
    await mentionAgain(tx, ctx, things, links)
    await tx.execute(sql`
      delete from file_deletes where file_id = any(${sql.param(kept.files)}::uuid[])`)
    const settled = await kind.settle?.(tx, ctx, { ...what, back })

    // No name and no text of it stays here; what of a series is back says neither.
    const facts = row.facts?.meeting ? { ...BARE, meeting: row.facts.meeting } : null
    await tx
      .update(deletions)
      .set({ restoredAt: now, kept: null, title: '', facts })
      .where(eq(deletions.id, row.id))
    return answer({ ...placed, ...settled }, missing)
  })
}

const BARE = { in: null, message: null, square: null, tasks: 0 }

/** Deletes one entry for ever. One whose thing is back is refused, and one already gone not found. */
export async function deleteForEver(
  db: Db,
  ctx: Actor,
  kinds: Restorables,
  id: DeletionId,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockEntry(tx, ctx.workspaceId, id)
    if (row.restoredAt) {
      const present = await kinds.get(row.objectType)?.present(tx, ctx.workspaceId, row.objectId)
      if (present) throw new IsBackError()
      await refuseAsNewer(tx, ctx, row)
    }
    await forget(tx, ctx, [row.id])
  })
}
