import {
  type DeletedKind,
  type DeletionId,
  idFrom,
  OBJECT_TYPES,
  type ObjectType,
  type RestoredResponse,
  type UserId,
  userId,
  workspaceId as workspaceIdSchema,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db, Tx } from '../../platform/db/client'
import { lockDeletions } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { NotFound } from '../../platform/errors'
import { stillIn, whoAre } from '../members'
import { sayPersonLeft } from '../members/left'
import { takeRemindersBack } from '../reminders/lent'
import { reminderTable } from '../reminders/mine'
import { type Sender, trace } from '../trace/store'
import { DeletedAgainError, IsBackError, RestoreExpiredError, TooOldError } from './errors'
import { forget } from './forget'
import { takeHeldBack } from './held'
import { keptSchema, rowsIn, type Kept } from './kept'
import type { Restorable, Told } from './kinds'
import { type EndsOf, partLinks, SHELL_LINKS } from './links'
import { mentionAgain } from './mentions'
import { changeBack, putBack } from './rows'
import { type DeletionRow, deletions, NO_FACTS } from './tables'
import { type End, keyOf, tableOf } from './things'
import { upgraded } from './upgrades'
import { handChanges, type Waiting } from './waits'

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

const isOver = (row: { until: Date; hasCopy: boolean }, now: Date) =>
  row.until < now || !row.hasCopy

/**
 * An entry that was brought back, whose thing is not there: it was deleted again. Says so where
 * that newer entry can still be used, and else what is true of it.
 */
async function refuseAsNewer(tx: Tx, { workspaceId, now }: Actor, row: DeletionRow) {
  const [newer] = await tx
    .select({ until: deletions.until, hasCopy: sql<boolean>`${deletions.kept} is not null` })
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
 * Says in the history of each task that came back without its person that they left the team.
 * Answers with the name of whose the thing `id` itself was; null when it is as it was.
 */
async function sayWhoLeft(
  tx: Tx,
  ctx: Actor,
  emptied: readonly Waiting[],
  id: string,
): Promise<string | null> {
  const tasksOf = new Map<UserId, string[]>()
  let whose: UserId | null = null
  for (const { for: lost, change } of emptied) {
    if (change.table !== 'tasks' || lost.table !== 'workspace_members') continue
    const person = userId.parse(lost.id)
    tasksOf.set(person, [...(tasksOf.get(person) ?? []), change.id])
    if (change.id === id) whose = person
  }
  for (const [person, tasks] of tasksOf) await sayPersonLeft(tx, ctx, person, tasks)
  return whose && ((await whoAre(tx, [whose])).get(whose)?.name ?? null)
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
  from: Sender,
): Promise<RestoredResponse> {
  const { workspaceId, now } = ctx
  return db.transaction(async (tx) => {
    const row = await lockEntry(tx, workspaceId, id)
    const kind = kinds.get(row.objectType)
    if (!kind) throw new NotFound('Deleted thing')
    const answer = async (told: Told, missingConnections: number): Promise<RestoredResponse> => {
      const present = await kind.present(tx, ctx, row.objectId)
      if (!present) throw new Error(`${row.objectType} ${row.objectId} is not there now`)
      return {
        type: row.objectType,
        objectId: row.objectId,
        ...present,
        meeting: row.facts?.meeting ?? null,
        elsewhere: null,
        renamedFrom: null,
        repeatsNoMore: false,
        seriesStays: false,
        personLeft: null,
        leftElsewhere: 0,
        ...told,
        missingConnections,
      }
    }
    if (row.restoredAt) {
      if (!(await kind.present(tx, ctx, row.objectId))) await refuseAsNewer(tx, ctx, row)
      return answer({}, 0)
    }
    if (isOver({ until: row.until, hasCopy: row.kept !== null }, now))
      throw new RestoreExpiredError()

    const things = await thingsOf(tx, row)
    const types = new Set<DeletedKind>([row.objectType, ...things.map((t) => t.type)])
    for (const k of kinds.values()) if (types.has(k.type)) await k.lock?.(tx, workspaceId)
    const kept = readKept(row)
    const ours = new Set(things.map(keyOf))
    if (isThing(row.objectType)) ours.add(keyOf({ type: row.objectType, id: row.objectId }))
    const what = {
      id: row.objectId,
      kept,
      isOurs: (thing: End) => ours.has(keyOf(thing)),
    }
    const tables: Record<string, EndsOf> = Object.assign(
      { ...SHELL_LINKS },
      ...[...kinds.values()].map((k) => k.links),
    )

    const placed = await kind.place?.(tx, ctx, what)
    await takeHeldBack(tx, ctx, row.id, kept)
    const missing = await partLinks(tx, ctx, kept, ours, tables)
    // A thing that is not there has no reminder: one left on it gives way to its own.
    await tx.execute(sql`
      delete from ${ident(reminderTable(ctx))} r using tombstones t
      where t.deletion_id = ${row.id} and r.object_type = t.object_type
        and r.object_id = t.object_id`)
    // Those by mention are read again below, from the texts of now.
    const waiting: Waiting[] = []
    // Nobody leaves between the look at who is still here and the rows that name them.
    const persons = rowsIn(kept.rows, 'tasks').flatMap(
      (t) => userId.safeParse(t.assignee_id).data ?? [],
    )
    await stillIn(tx, workspaceId, persons)
    const links = rowsIn(kept.rows, 'relations')
    for (const group of kept.rows) {
      const rows =
        group.table === 'relations' ? group.rows.filter((r) => r.origin !== 'mention') : group.rows
      const unlessThere = group.table in tables || group.table === 'save_marks'
      waiting.push(...(await putBack(tx, { ...group, rows }, unlessThere)))
    }
    await tx.execute(sql`delete from tombstones where deletion_id = ${row.id}`)
    for (const type of ['communication', 'meeting'] as const) {
      const ids = rowsIn(kept.rows, tableOf(type)).map((r) => String(r.id))
      await takeRemindersBack(tx, ctx, type, ids)
    }
    const changes = await changeBack(tx, ctx, kept.changed)
    await handChanges(tx, ctx, [...waiting, ...changes.waiting])
    for (const k of kinds.values()) await k.checkLinks?.(tx, ctx, what)
    await mentionAgain(tx, ctx, things, links)
    // One whose row did not come back stays due.
    const text = kept.files.length > 0 ? JSON.stringify(kept.rows) : ''
    const used = kept.files.filter((file) => text.includes(file))
    await tx.execute(sql`
      delete from file_deletes where file_id = any(${sql.param(used)}::uuid[])`)
    const settled = await kind.settle?.(tx, ctx, {
      ...what,
      stayed: changes.stayed,
      told: placed ?? {},
    })

    const personLeft = await sayWhoLeft(tx, ctx, waiting, row.objectId)

    // No name and no text of it stays here; what of a series is back says neither.
    const facts = row.facts?.meeting ? { ...NO_FACTS, meeting: row.facts.meeting } : null
    await tx
      .update(deletions)
      .set({ restoredAt: now, kept: null, title: '', facts })
      .where(eq(deletions.id, row.id))
    if (row.objectType === 'team') {
      const teamId = idFrom(workspaceIdSchema, row.objectId)
      await trace(tx, from, 'team_restored', { userId: ctx.by, teamId })
    }
    return answer({ ...placed, ...settled, personLeft }, missing)
  })
}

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
      const present = await kinds.get(row.objectType)?.present(tx, ctx, row.objectId)
      if (present) throw new IsBackError()
      await refuseAsNewer(tx, ctx, row)
    }
    await forget(tx, ctx, [row.id])
  })
}
