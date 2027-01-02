import { type TaskId, type UserId, userId } from '@ctws/contracts'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { teamMember, whoAre } from '../../shell/members'
import { getTask } from './queries'
import { type Task, tasks } from './tables'
import { takenBack } from './takenBack'

type Given = Pick<Task, 'assigneeId' | 'assignedById' | 'assigneeSeenAt'>

/** What an Undo needs of the person before. The timeline does not tell it. */
const before = z.object({ by: userId.nullable(), seenAt: z.iso.datetime().nullable() })

const NOBODY: Given = { assigneeId: null, assignedById: null, assigneeSeenAt: null }

/** Whose a task is from now on. Who gives one to himself has seen it. */
const givenTo = (ctx: Actor, to: UserId): Given => ({
  assigneeId: to,
  assignedById: ctx.by,
  assigneeSeenAt: to === ctx.by ? ctx.now : null,
})

/** What a task that is made with a person has in its row and in its log. */
export async function firstPerson(
  tx: Tx,
  ctx: Actor,
  to: UserId,
): Promise<{ set: Given; payload: object }> {
  const { id, name } = await teamMember(tx, ctx.workspaceId, to)
  return { set: givenTo(ctx, id), payload: { from: null, to: { id, name } } }
}

/**
 * What giving a task to a member, or to nobody, puts in its row and in its log. Taken
 * back at once, it is as it was to the person before. Throws for who is not in the team.
 */
export async function handOver(
  tx: Tx,
  ctx: Actor,
  task: { id: TaskId } & Given,
  to: UserId | null,
): Promise<{ set: Given; payload: object }> {
  const next = to === null ? null : await teamMember(tx, ctx.workspaceId, to)
  const was = task.assigneeId
    ? (await whoAre(tx, [task.assigneeId])).get(task.assigneeId)
    : undefined
  const change = {
    from: was ? { id: was.id, name: was.name } : null,
    to: next && { id: next.id, name: next.name },
  }
  const payload = {
    ...change,
    ...(was && {
      before: {
        by: task.assignedById,
        seenAt: task.assigneeSeenAt?.toISOString() ?? null,
      },
    }),
  }
  if (!next) return { set: NOBODY, payload }
  const back = await takenBack(tx, ctx, task.id, 'assignee_changed', change)
  const old = before.safeParse(back?.before).data
  const set = givenTo(ctx, next.id)
  if (!old) return { set, payload }
  const assigneeSeenAt = old.seenAt ? new Date(old.seenAt) : set.assigneeSeenAt
  return { set: { ...set, assignedById: old.by, assigneeSeenAt }, payload }
}

/** The person of the task has opened it. From anybody else, or a second time, it says nothing. */
export async function seeTask(q: Queryable, ctx: Actor, id: TaskId): Promise<void> {
  await getTask(q, ctx.workspaceId, id)
  if (ctx.by === null) return
  await q
    .update(tasks)
    .set({ assigneeSeenAt: ctx.now })
    .where(
      and(
        eq(tasks.id, id),
        eq(tasks.workspaceId, ctx.workspaceId),
        eq(tasks.assigneeId, ctx.by),
        isNull(tasks.assigneeSeenAt),
      ),
    )
}
