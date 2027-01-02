import { isDeepStrictEqual } from 'node:util'
import { taskId, type TaskId } from '@ctws/contracts'
import { addDays, dayIn, handOn, nextRepeatDay, rankBetween } from '@ctws/core'
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { instantOf, localOf } from '../../platform/zone'
import { copyRelations, syncMentions } from '../../shell/relations'
import { copyResources } from '../../shell/resources'
import { taskLog } from './log'
import { type Task, tasks } from './tables'

/** What a repeat counts from: the account's day and zone, which the request knows. */
export type Calendar = { today: string; zone: string }

const DAY_MS = 86_400_000

/** The same wall-clock time in `zone`, `days` later: a deadline at 16:00 stays at 16:00. */
function shiftDue(due: Date, days: number, zone: string): Date {
  const local = localOf(due, zone)
  return instantOf(`${addDays(local.slice(0, 10), days)}${local.slice(10)}`, zone)
}

/**
 * For each of these tasks that is a finished occurrence with newer ones, the newest: what a link to
 * it is about now.
 */
async function newestOccurrences(
  tx: Tx,
  ctx: Actor,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map()
  const found = rowsOf(
    await tx.execute(sql`
      with recursive later(was, id, status, next_id, step) as (
        select id, id, status, next_id, 0 from tasks
        where workspace_id = ${ctx.workspaceId} and id in ${ids}
        union all
        select l.was, t.id, t.status, t.next_id, l.step + 1
        from later l join tasks t on t.id = l.next_id and t.deleted_at is null
        where l.status in ('done', 'cancelled')
      )
      select distinct on (was) was, id from later order by was, step desc`),
    z.object({ was: z.string(), id: z.string() }),
  )
  return new Map(found.filter((f) => f.was !== f.id).map((f) => [f.was, f.id]))
}

/** The day a repeating task counts from. */
const anchorOf = (row: Task, cal: Calendar): string | null =>
  row.scheduledOn ?? (row.dueAt ? dayIn(row.dueAt, cal.zone) : null)

/**
 * Whether `next` still repeats as `row` made it to. With no rule or no day left on the finished
 * one there is nothing to hold it against, and it passes.
 */
export function repeatsAsMade(row: Task, next: Task, cal: Calendar): boolean {
  const anchor = anchorOf(row, cal)
  if (!row.repeat || anchor === null) return true
  // Not as text: the database keeps the keys of JSON in an order of its own.
  return isDeepStrictEqual(next.repeat, handOn(row.repeat, anchor))
}

/**
 * Makes the next one of a repeating task that was just done or cancelled, once: the same title,
 * notes, project, parent, stage and person, to do, right after it among its siblings. Its plan and its
 * deadline move together by the same number of days, so a deadline three days after the plan
 * stays three days after it. Nothing is made when the rule has run out, or the next was made
 * already. Returns the new task's id. The caller holds the tree lock.
 */
export async function comeRound(
  tx: Tx,
  ctx: Actor,
  row: Task,
  cal: Calendar,
): Promise<TaskId | null> {
  if (!row.repeat || row.nextId !== null) return null
  const anchor = anchorOf(row, cal)
  if (anchor === null) return null
  const nextDay = nextRepeatDay(row.repeat, { anchor, today: cal.today, doneOn: cal.today })
  if (nextDay === null) return null
  const days = Math.round((Date.parse(nextDay) - Date.parse(anchor)) / DAY_MS)

  const [after] = await tx
    .select({ rank: tasks.rank })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, row.projectId),
        row.parentId ? eq(tasks.parentId, row.parentId) : isNull(tasks.parentId),
        isNull(tasks.deletedAt),
        gt(tasks.rank, row.rank),
      ),
    )
    .orderBy(asc(tasks.rank), asc(tasks.id))
    .limit(1)

  const id = newId(taskId)
  const [next] = await tx
    .insert(tasks)
    .values({
      id,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      parentId: row.parentId,
      title: row.title,
      notes: row.notes,
      status: 'todo',
      scheduledOn: row.scheduledOn ? addDays(row.scheduledOn, days) : null,
      dueAt: row.dueAt ? shiftDue(row.dueAt, days, cal.zone) : null,
      stageId: row.stageId,
      stageSince: row.stageId ? ctx.now : null,
      repeat: handOn(row.repeat, anchor),
      // The same person's, who knows of the series. Not logged: nobody was given anything.
      ...(row.assigneeId && {
        assigneeId: row.assigneeId,
        assignedById: row.assignedById,
        assigneeSeenAt: ctx.now,
      }),
      rank: rankBetween(row.rank, after?.rank ?? null),
      madeById: ctx.by,
      changedById: ctx.by,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .returning()
  await tx.update(tasks).set({ nextId: id }).where(eq(tasks.id, row.id))
  // The people, meetings and documents linked by hand are the series', not one occurrence's.
  const was = { type: 'task' as const, id: row.id }
  await copyRelations(tx, ctx, was, { type: 'task', id }, (far) =>
    newestOccurrences(
      tx,
      ctx,
      far.flatMap((e) => (e.type === 'task' ? [e.id] : [])),
    ),
  )
  await copyResources(tx, ctx, was, { type: 'task', id })

  const log = taskLog(tx, ctx)
  await log.append(id, 'created', {
    from: null,
    to: {
      title: next!.title,
      status: next!.status,
      parentId: next!.parentId,
      projectId: next!.projectId,
    },
  })
  if (next!.notes) await syncMentions(tx, ctx, { type: 'task', id }, 'notes', next!.notes)
  return id
}
