import {
  type CreateTaskBody,
  type DeletedResponse,
  type ChangedTaskResponse,
  type madeTaskResponse,
  MAX_TASK_DEPTH,
  type ProjectId,
  type TaskEventType,
  stageId,
  taskId,
  type TaskId,
  type TaskPosition,
  type UpdateTaskBody,
  type UserId,
  userId,
  type WorkspaceId,
  projectId,
} from '@ctws/contracts'
import { carryFrom, derivedStatus, rankBetween } from '@ctws/core'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import type { Save } from '../../platform/http/saveOrder'
import { events } from '../../shell/events'
import { markOf } from '../../shell/saves'
import { madeBefore } from '../../shell/made'
import { newId } from '../../platform/db/ids'
import { lockDeletions } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { againOnDeadlock } from '../../platform/db/deadlock'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { bury, type Grave } from '../../shell/tombstones'
import { editedAt } from '../../platform/db/time'
import { ChangedSinceError } from '../../platform/errors'
import { isoOrNull } from '../../platform/values'
import {
  assertProjectsVisible,
  getStage,
  type GoesWithProject,
  stagesOf,
} from '../../shell/projects'
import {
  assertStill,
  changedBy,
  inTheLog,
  isPersonLeftSql,
  lastChangedBy,
  nameOfOther,
} from '../../shell/members'
import { moveLaterLinks, syncMentions } from '../../shell/relations'
import { isReminded } from '../../shell/reminders'
import {
  BothNeighboursError,
  DependencyCycleError,
  DepthLimitError,
  DerivedFieldError,
  InvalidNeighbourError,
  MoveCycleError,
  RepeatNeedsADateError,
  RepeatOnParentError,
  RepeatTakesNoChildrenError,
} from './errors'
import { type Calendar, comeRound, repeatsAsMade } from './repeat'
import { taskLog } from './log'
import { firstPerson, handOver } from './person'
import { takenBack } from './takenBack'
import { getTask, lockTask, visibleTasks } from './queries'
import { type Task, taskDependencies, tasks } from './tables'
import { childStatuses, depthOf, lockTaskTree } from './tree'

/**
 * When a task that takes `to` was completed, and by whom: as it was before, if that takes a change
 * back.
 */
async function completionOf(
  tx: Tx,
  ctx: Actor,
  task: Task,
  to: Task['status'],
): Promise<Pick<Task, 'completedAt' | 'completedById'>> {
  // Set means "currently done", so leaving done clears it.
  if (to !== 'done') return { completedAt: null, completedById: null }
  const back = await takenBack(tx, ctx, task.id, 'status_changed', { from: task.status, to })
  const completedAt = instantIn(back?.completedAt)
  if (!completedAt) return { completedAt: ctx.now, completedById: ctx.by }
  return { completedAt, completedById: userId.safeParse(back?.completedBy).data ?? ctx.by }
}

/** An instant a change was logged with; null when it has none, as an older one does. */
const instantIn = (value: unknown) => (typeof value === 'string' ? new Date(value) : null)

/**
 * What a status change is logged with, for one taking it back: when the task had been completed,
 * and by whom if that was somebody else.
 */
const wasCompleted = (ctx: Actor, { completedAt, completedById }: Task) => ({
  ...(completedAt && { completedAt: completedAt.toISOString() }),
  ...(completedAt && completedById && completedById !== ctx.by && { completedBy: completedById }),
})

/**
 * A parent's status is worked out from its children and written into its own `status`
 * column, so every read that filters by status sees it without recursing. This settles the chain
 * above a task whose status, place or existence just changed: each ancestor in turn, bottom up,
 * written only when its derived status differs from what it holds, and logged as a
 * `status_changed` with `derived: true` so the review can tell it from a change somebody made.
 *
 * `removed` says the caller just took a child away: an ancestor left with no live children has
 * turned back into a leaf, which is logged once and keeps the status it had derived.
 *
 * Runs inside the caller's transaction under the tree lock; a chain is at most MAX_TASK_DEPTH
 * long, so the walk is bounded.
 */
export async function settleAncestors(
  tx: Tx,
  ctx: Actor,
  parentId: TaskId | null,
  opts: { removed?: boolean } = {},
): Promise<void> {
  const log = taskLog(tx, ctx)
  let id = parentId
  let removed = opts.removed ?? false
  while (id !== null) {
    const [parent] = await tx.select().from(tasks).where(eq(tasks.id, id)).for('update')
    if (!parent) return
    const derived = derivedStatus(await childStatuses(tx, parent.id))
    if (derived === null) {
      // No live children left: a leaf again, keeping the last derived status.
      if (removed) await log.append(parent.id, 'became_leaf', { status: parent.status })
      removed = false
    } else if (derived !== parent.status) {
      await tx
        .update(tasks)
        .set({
          status: derived,
          ...(await completionOf(tx, ctx, parent, derived)),
          updatedAt: editedAt(ctx.now, tasks.updatedAt),
        })
        .where(eq(tasks.id, parent.id))
      await log.append(parent.id, 'status_changed', {
        from: parent.status,
        to: derived,
        derived: true,
        ...wasCompleted(ctx, parent),
      })
      removed = false
    } else {
      // Unchanged here means unchanged above: a parent's status depends on its children alone.
      return
    }
    id = parent.parentId
  }
}

/**
 * What happens to a leaf that is about to get its first child: it is logged as a parent
 * from now on, and its planned day, which only a leaf can have, moves down to the new
 * child when that child has none, or is dropped. Returns the planned day the child should take.
 * Call before the child is written, while the parent is still a leaf.
 */
export async function becomeParent(tx: Tx, ctx: Actor, parent: Task): Promise<string | null> {
  if ((await childStatuses(tx, parent.id)).length > 0) return null
  const log = taskLog(tx, ctx)
  await log.append(parent.id, 'became_parent', {})
  if (parent.scheduledOn === null) return null
  await tx
    .update(tasks)
    .set({ scheduledOn: null, updatedAt: editedAt(ctx.now, tasks.updatedAt) })
    .where(eq(tasks.id, parent.id))
  await log.append(parent.id, 'scheduled_changed', { from: parent.scheduledOn, to: null })
  return parent.scheduledOn
}

type Made = { task: Task; replaced?: z.input<typeof madeTaskResponse>['replaced'] }

/** In a team, what a leaf is before its first subtask, for the Undo of that; of a parent nothing. */
async function ownOf(tx: Tx, ctx: Actor, parent: Task): Promise<Made['replaced']> {
  if (!ctx.isTeam || (await childStatuses(tx, parent.id)).length > 0) return undefined
  const { id, status, scheduledOn } = parent
  return { parent: { id, status, scheduledOn } }
}

/**
 * Appends a task after its last sibling. Under a parent it takes the parent's project; the
 * requested project must still be visible, as on move. A repeating one made done or cancelled
 * makes its next one, as if marked so at once.
 */
export async function createTask(
  db: Db,
  ctx: Actor,
  input: CreateTaskBody,
  cal: Calendar,
): Promise<Made> {
  return db.transaction(async (tx) => {
    await lockTaskTree(tx, ctx.workspaceId)
    const id = input.id ?? newId(taskId)
    const named = { type: 'task', id: input.id, entity: 'Task' } as const
    if (await madeBefore(tx, ctx, tasks, named))
      return { task: await getTask(tx, ctx.workspaceId, id) }
    await assertProjectsVisible(tx, ctx.workspaceId, [input.projectId])
    let projectId = input.projectId

    let scheduledOn = input.scheduledOn ?? null
    let replaced: Made['replaced']
    if (input.parentId) {
      const parent = await lockTask(tx, ctx.workspaceId, input.parentId)
      if (parent.repeat) throw new RepeatTakesNoChildrenError()
      if ((await depthOf(tx, parent.id)) + 1 > MAX_TASK_DEPTH) throw new DepthLimitError()
      projectId = parent.projectId
      replaced = await ownOf(tx, ctx, parent)
      const handedDown = await becomeParent(tx, ctx, parent)
      if (scheduledOn === null) scheduledOn = handedDown
    }

    const [last] = await tx
      .select({ rank: tasks.rank })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, projectId),
          input.parentId ? eq(tasks.parentId, input.parentId) : isNull(tasks.parentId),
          isNull(tasks.deletedAt),
        ),
      )
      .orderBy(desc(tasks.rank), desc(tasks.id))
      .limit(1)

    if (input.repeat && scheduledOn === null && !input.dueAt) throw new RepeatNeedsADateError()

    const stage = input.stageId
      ? await getStage(tx, ctx.workspaceId, projectId, input.stageId)
      : null
    const given = input.assigneeId ? await firstPerson(tx, ctx, input.assigneeId) : null
    const [row] = await tx
      .insert(tasks)
      .values({
        id,
        workspaceId: ctx.workspaceId,
        projectId,
        parentId: input.parentId ?? null,
        title: input.title,
        notes: input.notes ?? null,
        status: input.status,
        scheduledOn,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        stageId: stage?.id ?? null,
        stageSince: stage ? ctx.now : null,
        completedAt: input.status === 'done' ? ctx.now : null,
        completedById: input.status === 'done' ? ctx.by : null,
        ...given?.set,
        repeat: input.repeat ?? null,
        madeById: ctx.by,
        changedById: ctx.by,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        rank: rankBetween(last?.rank ?? null, null),
      })
      .returning()

    await taskLog(tx, ctx).append(row!.id, 'created', {
      from: null,
      to: { title: row!.title, status: row!.status, parentId: row!.parentId, projectId },
    })
    if (stage)
      await taskLog(tx, ctx).append(row!.id, 'stage_changed', { from: null, to: stage.name })
    if (given) await taskLog(tx, ctx).append(row!.id, 'assignee_changed', given.payload)
    const closed = row!.status === 'done' || row!.status === 'cancelled'
    const next = closed ? await comeRound(tx, ctx, row!, cal) : null
    await settleAncestors(tx, ctx, row!.parentId)
    if (row!.notes) await syncMentions(tx, ctx, { type: 'task', id: row!.id }, 'notes', row!.notes)
    return { task: next ? { ...row!, nextId: next } : row!, replaced }
  })
}

/** A task's own fields: everything a PATCH carries but its position. */
type Fields = Pick<
  UpdateTaskBody,
  | 'title'
  | 'notes'
  | 'status'
  | 'scheduledOn'
  | 'dueAt'
  | 'stageId'
  | 'repeat'
  | 'assigneeId'
  | 'from'
>

/** The event that says a field was changed; how a task repeats has none. */
const SAID: Record<string, TaskEventType | undefined> = {
  title: 'title_changed',
  status: 'status_changed',
  scheduledOn: 'scheduled_changed',
  dueAt: 'due_changed',
  stageId: 'stage_changed',
  assigneeId: 'assignee_changed',
  projectId: 'moved',
  parentId: 'moved',
}

/** The events of a field. Who moves a task to another project takes its stage away. */
function eventsOfField(field: string): SQL | undefined {
  const type = SAID[field]
  if (!type) return undefined
  const named = eq(events.type, type)
  return field === 'stageId'
    ? or(
        named,
        and(eq(events.type, 'moved'), sql`${events.payload} #> '{to,projectId}' is not null`),
      )
    : named
}

const withDueDate = <T extends { dueAt?: string | null | undefined }>(fields: T) => ({
  ...fields,
  ...(fields.dueAt && { dueAt: new Date(fields.dueAt) }),
})

const assertTaskStill = (
  tx: Tx,
  ctx: Actor,
  task: Task,
  ifStill: NonNullable<UpdateTaskBody['ifStill']>,
  next: UpdateTaskBody,
) =>
  assertStill(
    tx,
    ctx,
    { ifStill: withDueDate(ifStill), next: withDueDate(next), now: task },
    inTheLog(tx, ctx, { type: 'task', id: task.id }, eventsOfField, lastChangedBy(task)),
  )

/**
 * Who else has changed the task or any under it, or put one there, last. How a task repeats and its
 * notes are not in the log, so who changed each last is asked too. That its person has left is no
 * change to it.
 */
async function otherOn(tx: Tx, ctx: Actor, id: TaskId): Promise<UserId | null> {
  const [other] = rowsOf(
    await tx.execute(sql`
      with recursive under(id) as (
        select ${id}::uuid
        union
        select t.id from tasks t join under u on t.parent_id = u.id
        where t.workspace_id = ${ctx.workspaceId}
      ), done(by, at) as (
        select by_id, occurred_at from events ev
        where workspace_id = ${ctx.workspaceId} and object_type = 'task'
          and object_id in (select id from under) and not ${isPersonLeftSql('ev')}
        union all
        select changed_by_id, updated_at from tasks
        where workspace_id = ${ctx.workspaceId} and id in (select id from under)
      )
      select by from done where by <> ${ctx.by} order by at desc limit 1`),
    z.object({ by: userId }),
  )
  return other?.by ?? null
}

/** Throws when somebody else has done that. */
async function assertUntouched(tx: Tx, ctx: Actor, id: TaskId): Promise<void> {
  const other = await otherOn(tx, ctx, id)
  if (other) throw new ChangedSinceError(await nameOfOther(tx, ctx, other))
}

type Changed = { task: Task } & Pick<ChangedTaskResponse, 'replaced' | 'nextKept'>

/** What a PATCH is about to replace of a task, locked as it is. */
async function replacedBy(
  tx: Tx,
  ctx: Actor,
  before: Task,
  body: UpdateTaskBody,
): Promise<NonNullable<Changed['replaced']>> {
  const was = { ...before, dueAt: isoOrNull(before.dueAt) }
  const fields = (
    ['title', 'status', 'scheduledOn', 'dueAt', 'stageId', 'repeat', 'assigneeId'] as const
  ).filter((field) => body[field] !== undefined)
  const own = Object.fromEntries(fields.map((field) => [field, was[field]]))
  if (body.projectId === undefined) return own
  const { id, projectId, parentId } = before
  const [next] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        siblingsOf(before),
        or(gt(tasks.rank, before.rank), and(eq(tasks.rank, before.rank), gt(tasks.id, id))),
      ),
    )
    .orderBy(asc(tasks.rank), asc(tasks.id))
    .limit(1)
  const parent =
    body.parentId && body.parentId !== parentId
      ? await ownOf(tx, ctx, await lockTask(tx, ctx.workspaceId, body.parentId))
      : undefined
  const staged = await stagesIn(tx, ctx, await descendantsOf(tx, id))
  return {
    ...own,
    projectId,
    parentId,
    beforeId: next?.id ?? null,
    ...(staged.length > 0 && {
      stages: staged.flatMap((one) => (one.stageId ? [{ id: one.id, stageId: one.stageId }] : [])),
    }),
    ...parent,
  }
}

/**
 * Of a repeating task opened again whose next one stays: who else has changed that, or put a task
 * under it. Nobody else, and it is not said: what the person did to it himself he knows.
 */
async function whoKeptNext(
  tx: Tx,
  ctx: Actor,
  before: Task,
  after: Task,
): Promise<Changed['nextKept']> {
  const wasFinished = before.status === 'done' || before.status === 'cancelled'
  const isOpen = after.status !== 'done' && after.status !== 'cancelled'
  if (!wasFinished || !isOpen || after.nextId === null) return undefined
  const other = await otherOn(tx, ctx, after.nextId)
  return other ? { by: await nameOfOther(tx, ctx, other) } : undefined
}

/**
 * Applies a PATCH in one transaction: the move first, when it names a position, then the task's
 * own fields. A refused move leaves the fields as they were. A `save` that this editor has since
 * replaced, or sent already, writes nothing. In a team it says what it replaced, for its Undo.
 */
export async function updateTask(
  db: Db,
  ctx: Actor,
  id: TaskId,
  body: UpdateTaskBody,
  cal: Calendar,
  save: Save | null = null,
): Promise<Changed> {
  const { projectId, parentId, beforeId, afterId, ifStill, ...fields } = body
  return againOnDeadlock(() =>
    db.transaction(async (tx) => {
      const mark = await markOf(tx, ctx.workspaceId, save)
      if (mark.isLate) return { task: await getTask(tx, ctx.workspaceId, id) }
      let before: Task | null = null
      if (ctx.isTeam || ifStill) {
        // In the order in which a move takes them.
        if (projectId !== undefined) await lockTaskTree(tx, ctx.workspaceId)
        before = await lockTask(tx, ctx.workspaceId, id)
        if (ifStill) await assertTaskStill(tx, ctx, before, ifStill, body)
      }
      const replaced =
        before && ctx.isTeam && !ifStill ? await replacedBy(tx, ctx, before, body) : undefined
      const moved =
        projectId !== undefined && parentId !== undefined
          ? await moveTask(
              tx,
              ctx,
              id,
              { projectId, parentId, beforeId, afterId },
              Boolean(ifStill),
            )
          : null
      const task =
        Object.keys(fields).length > 0 || !moved
          ? await editTask(tx, ctx, id, fields, cal, mark.of(id).last)
          : moved
      await mark.written(id)
      if (!before || !ctx.isTeam) return { task }
      // A stage goes with a move to another project alone.
      const { stages, ...others } = replaced ?? {}
      return {
        task,
        replaced: stages && task.projectId !== before.projectId ? { ...others, stages } : others,
        nextKept: await whoKeptNext(tx, ctx, before, task),
      }
    }),
  )
}

/**
 * The notes a patch leaves. Told what they were written from, only what changed since is changed
 * (`carryFrom`), as in a note; else they are as sent.
 */
function notesAfter(stored: string | null, { notes, from }: Fields, last?: number) {
  if (notes === undefined || !from) return notes
  const joined = carryFrom(stored ?? '', notes ?? '', from, last)
  return joined.trim() === '' ? null : joined
}

/**
 * Patches the task's own fields, one event per field that changed. A patch that changes nothing
 * writes nothing, so it does not count as activity. Status touches another task only to make a
 * repeating one's next, when it is done or cancelled.
 */
async function editTask(
  tx: Tx,
  ctx: Actor,
  id: TaskId,
  patch: Fields,
  cal: Calendar,
  last?: number,
): Promise<Task> {
  const row = await lockTask(tx, ctx.workspaceId, id)

  // A repeat is a leaf's, and counts from a day: one of the two must stay.
  const repeat = patch.repeat === undefined ? row.repeat : patch.repeat
  if (repeat) {
    if (patch.repeat && (await childStatuses(tx, row.id)).length > 0) {
      throw new RepeatOnParentError()
    }
    const scheduledOn = patch.scheduledOn === undefined ? row.scheduledOn : patch.scheduledOn
    const dueAt = patch.dueAt === undefined ? row.dueAt : patch.dueAt
    if (scheduledOn === null && dueAt === null) throw new RepeatNeedsADateError()
  }

  // A parent's status and planned day are its children's to decide.
  if (patch.status !== undefined || patch.scheduledOn !== undefined) {
    if ((await childStatuses(tx, row.id)).length > 0) {
      throw new DerivedFieldError(patch.status !== undefined ? 'status' : 'scheduledOn')
    }
  }

  const set: PgUpdateSetSource<typeof tasks> = {}
  const events: { type: TaskEventType; payload: unknown }[] = []

  if (patch.title !== undefined && patch.title !== row.title) {
    set.title = patch.title
    events.push({ type: 'title_changed', payload: { from: row.title, to: patch.title } })
  }
  const notes = notesAfter(row.notes, patch, last)
  if (notes !== undefined && notes !== row.notes) set.notes = notes
  if (patch.status !== undefined && patch.status !== row.status) {
    set.status = patch.status
    Object.assign(set, await completionOf(tx, ctx, row, patch.status))
    events.push({
      type: 'status_changed',
      payload: { from: row.status, to: patch.status, ...wasCompleted(ctx, row) },
    })
  }
  if (patch.scheduledOn !== undefined && patch.scheduledOn !== row.scheduledOn) {
    set.scheduledOn = patch.scheduledOn
    events.push({
      type: 'scheduled_changed',
      payload: { from: row.scheduledOn, to: patch.scheduledOn },
    })
  }
  if (patch.dueAt !== undefined) {
    const next = patch.dueAt === null ? null : new Date(patch.dueAt)
    if (next?.getTime() !== row.dueAt?.getTime()) {
      set.dueAt = next
      events.push({
        type: 'due_changed',
        payload: { from: isoOrNull(row.dueAt), to: isoOrNull(next) },
      })
    }
  }
  // Not logged: how a task repeats is not progress, and the review reads the log as progress.
  const repeatChanged =
    patch.repeat !== undefined && JSON.stringify(patch.repeat) !== JSON.stringify(row.repeat)
  if (repeatChanged) set.repeat = patch.repeat ?? null
  if (patch.stageId !== undefined && patch.stageId !== row.stageId) {
    // One of this task's project's stages, by name in the log so the review can read it.
    const from = row.stageId
      ? await getStage(tx, ctx.workspaceId, row.projectId, row.stageId)
      : null
    const to = patch.stageId
      ? await getStage(tx, ctx.workspaceId, row.projectId, patch.stageId)
      : null
    const named = { from: from?.name ?? null, to: to?.name ?? null }
    const back = to && (await takenBack(tx, ctx, id, 'stage_changed', named))
    set.stageId = to?.id ?? null
    set.stageSince = to ? (instantIn(back?.since) ?? ctx.now) : null
    events.push({
      type: 'stage_changed',
      payload: { ...named, ...(row.stageSince ? { since: row.stageSince.toISOString() } : {}) },
    })
  }
  if (patch.assigneeId !== undefined && patch.assigneeId !== row.assigneeId) {
    const given = await handOver(tx, ctx, row, patch.assigneeId)
    Object.assign(set, given.set)
    events.push({ type: 'assignee_changed', payload: given.payload })
  } else if (row.assigneeId !== null && row.assigneeId === ctx.by) {
    // He plans or starts it, so he knows of it.
    const isTaken = set.status !== undefined || set.scheduledOn !== undefined
    if (isTaken && row.assigneeSeenAt === null) set.assigneeSeenAt = ctx.now
  }
  if (events.length === 0 && set.notes === undefined && !repeatChanged) return row

  Object.assign(set, changedBy(ctx, editedAt(ctx.now, tasks.updatedAt)))
  let [updated] = await tx.update(tasks).set(set).where(eq(tasks.id, id)).returning()
  const log = taskLog(tx, ctx)
  if (patch.notes !== undefined && set.notes !== undefined)
    await log.notesWritten(id, { from: row.notes, to: patch.notes })
  for (const e of events) await log.append(id, e.type, e.payload)
  if (set.status !== undefined) {
    // A status change is a shape change for the parent: take the tree lock before settling.
    await lockTaskTree(tx, ctx.workspaceId)
    if (set.status === 'done' || set.status === 'cancelled') {
      const next = await comeRound(tx, ctx, updated!, cal)
      if (next) updated = { ...updated!, nextId: next }
    } else if (row.status === 'done' || row.status === 'cancelled') {
      // Opened again: the next one it made goes, if nobody has touched it since.
      if (await takeBackNext(tx, ctx, updated!, cal)) updated = { ...updated!, nextId: null }
    }
    await settleAncestors(tx, ctx, row.parentId)
  }
  if (set.notes !== undefined) {
    await syncMentions(tx, ctx, { type: 'task', id }, 'notes', updated!.notes)
  }
  return updated!
}

const descendant = z.object({ id: taskId, depth: z.number(), live: z.boolean() })

type Descendant = z.output<typeof descendant>

/**
 * Every row under `rootId` (itself at depth 0) and whether it is live. The cycle check reads all
 * rows, the height check only live ones, and the project cascade writes all of them.
 *
 * The depth bound can cut the walk short, but only where the destination would sit more than
 * MAX_TASK_DEPTH below the moved task, which the depth check in `moveTask` always refuses; keep that
 * check after this one.
 */
async function descendantsOf(q: Queryable, rootId: TaskId): Promise<Descendant[]> {
  const result = await q.execute(sql`
    with recursive subtree(id, depth, deleted_at) as (
      select id, 0, deleted_at from tasks where id = ${rootId}
      union
      select t.id, s.depth + 1, t.deleted_at
      from tasks t join subtree s on t.parent_id = s.id
      where s.depth < ${MAX_TASK_DEPTH}
    )
    select id, depth, (deleted_at is null) as live from subtree
  `)
  return rowsOf(result, descendant)
}

/** Where a task stood before a move to another project, as the move is logged with it. */
const stood = z.object({ id: taskId, stageId, since: z.iso.datetime() })

/** The stages in a subtree: the ones its project does not let go with it. */
async function stagesIn(tx: Tx, ctx: Actor, subtree: readonly Descendant[]) {
  const rows = await tx
    .select({ id: tasks.id, stageId: tasks.stageId, since: tasks.stageSince })
    .from(tasks)
    .where(
      within(
        scoped(tasks, ctx.workspaceId),
        inArray(
          tasks.id,
          subtree.map((d) => d.id),
        ),
        isNotNull(tasks.stageId),
      ),
    )
  return rows.map((r) => ({ ...r, since: (r.since ?? ctx.now).toISOString() }))
}

/**
 * A move taken back gives each task still under it the stage it stood at, since when it did, if
 * the project has that stage yet. An older move has none in the log.
 */
async function putStagesBack(
  tx: Tx,
  ctx: Actor,
  project: ProjectId,
  subtree: readonly Descendant[],
  logged: unknown,
): Promise<void> {
  const { data = [] } = z.array(stood).safeParse(logged)
  const have = new Set(
    (await stagesOf(tx, ctx.workspaceId, [project])).get(project)?.map((s) => s.id),
  )
  const here = new Set(subtree.map((d) => d.id))
  for (const { id, stageId, since } of data)
    if (have.has(stageId) && here.has(id))
      await tx
        .update(tasks)
        .set({ stageId, stageSince: new Date(since) })
        .where(eq(tasks.id, id))
}

/**
 * Moves a task to a new parent, possibly in another project, at the slot next to the neighbour
 * the client names. Under a parent the parent's project wins, as on create. The caller's
 * transaction must not have written yet: the tree lock is its first statement.
 */
async function moveTask(
  tx: Tx,
  ctx: Actor,
  id: TaskId,
  input: TaskPosition,
  isUndo: boolean,
): Promise<Task> {
  if (input.beforeId !== undefined && input.afterId !== undefined) {
    throw new BothNeighboursError()
  }

  await lockTaskTree(tx, ctx.workspaceId)
  const task = await lockTask(tx, ctx.workspaceId, id)
  await assertProjectsVisible(tx, ctx.workspaceId, [input.projectId])
  const projectId = input.projectId

  // A deleted parent reads as not found.
  const parent = input.parentId ? await lockTask(tx, ctx.workspaceId, input.parentId) : null
  if (parent?.repeat && parent.id !== task.parentId) throw new RepeatTakesNoChildrenError()
  const destProjectId = parent ? parent.projectId : projectId
  const destParentId = parent ? parent.id : null

  const subtree = await descendantsOf(tx, id)
  if (destParentId !== null && subtree.some((d) => d.id === destParentId))
    throw new MoveCycleError()

  // The parent's depth plus the moved subtree's live height, not its row count.
  const parentDepth = destParentId === null ? 0 : await depthOf(tx, destParentId)
  const liveHeight = Math.max(...subtree.filter((d) => d.live).map((d) => d.depth)) + 1
  if (parentDepth + liveHeight > MAX_TASK_DEPTH) throw new DepthLimitError()

  const rank = await rankFor(tx, { id, destProjectId, destParentId, input, isUndo })

  const parentChanged = destParentId !== task.parentId
  const projectChanged = destProjectId !== task.projectId

  // Arriving under a leaf turns it into a parent; the moved task keeps its own planned day, so
  // what the new parent hands down goes nowhere.
  if (parentChanged && parent) await becomeParent(tx, ctx, parent)

  const place = {
    from: { parentId: task.parentId, ...(projectChanged ? { projectId: task.projectId } : {}) },
    to: { parentId: destParentId, ...(projectChanged ? { projectId: destProjectId } : {}) },
  }
  // Read before the stages go, and before this move is in the log.
  const staged = projectChanged ? await stagesIn(tx, ctx, subtree) : []
  const back = projectChanged ? await takenBack(tx, ctx, id, 'moved', place) : null

  let [updated] = await tx
    .update(tasks)
    .set({
      parentId: destParentId,
      projectId: destProjectId,
      rank,
      ...changedBy(ctx, editedAt(ctx.now, tasks.updatedAt)),
      // A stage is the old project's, so it does not travel.
      ...(projectChanged ? { stageId: null, stageSince: null } : {}),
    })
    .where(eq(tasks.id, id))
    .returning()

  if (projectChanged) {
    // Deleted rows too: their logged history is counted by the project they sit in. A stage is
    // the old project's, so it does not travel.
    await tx.execute(sql`
      with recursive subtree(id) as (
        select ${id}::uuid
        union
        select t.id from tasks t join subtree s on t.parent_id = s.id
      )
      update tasks
      set project_id = ${destProjectId}, stage_id = null, stage_since = null,
          updated_at = ${editedAt(ctx.now, sql`updated_at`)}
      where id in (select id from subtree) and project_id <> ${destProjectId}
    `)
    if (back) {
      await putStagesBack(tx, ctx, destProjectId, subtree, back.stages)
      ;[updated] = await tx.select().from(tasks).where(eq(tasks.id, id))
    }
  }

  // A pure reorder is not logged, so tidying up never reads as progress. The descendants the
  // cascade carried along get no event of their own.
  if (parentChanged || projectChanged) {
    await taskLog(tx, ctx).append(id, 'moved', {
      ...place,
      ...(staged.length > 0 ? { stages: staged } : {}),
    })
  }

  if (parentChanged) {
    await settleAncestors(tx, ctx, task.parentId, { removed: true })
    await settleAncestors(tx, ctx, destParentId)
  }

  return updated!
}

/** The live tasks beside one at a place, itself not among them. */
const siblingsOf = ({ id, projectId, parentId }: Pick<Task, 'id' | 'projectId' | 'parentId'>) =>
  and(
    eq(tasks.projectId, projectId),
    parentId === null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId),
    isNull(tasks.deletedAt),
    ne(tasks.id, id),
  )

/**
 * The rank for the slot: `beforeId` lands ahead of that sibling, `afterId` behind it, neither at
 * the end. Only the moved row is written, never its siblings. An Undo names a sibling from before:
 * where that one has gone since, the end it is.
 */
async function rankFor(
  tx: Queryable,
  args: {
    id: TaskId
    destProjectId: ProjectId
    destParentId: TaskId | null
    input: TaskPosition
    isUndo: boolean
  },
): Promise<string> {
  const { id, destProjectId, destParentId, input } = args
  const siblings = siblingsOf({ id, projectId: destProjectId, parentId: destParentId })

  const neighbourId = input.beforeId ?? input.afterId
  if (neighbourId === undefined) {
    const [last] = await tx
      .select({ rank: tasks.rank })
      .from(tasks)
      .where(siblings)
      .orderBy(desc(tasks.rank), desc(tasks.id))
      .limit(1)
    return rankBetween(last?.rank ?? null, null)
  }

  const [neighbour] = await tx
    .select({ rank: tasks.rank })
    .from(tasks)
    .where(and(siblings, eq(tasks.id, neighbourId)))
  if (!neighbour) {
    if (args.isUndo)
      return rankFor(tx, { ...args, input: { projectId: destProjectId, parentId: destParentId } })
    throw new InvalidNeighbourError()
  }

  // Strictly before or after: ranks are not unique, and rankBetween needs before < after.
  if (input.beforeId !== undefined) {
    const [prev] = await tx
      .select({ rank: tasks.rank })
      .from(tasks)
      .where(and(siblings, lt(tasks.rank, neighbour.rank)))
      .orderBy(desc(tasks.rank), desc(tasks.id))
      .limit(1)
    return rankBetween(prev?.rank ?? null, neighbour.rank)
  }

  const [next] = await tx
    .select({ rank: tasks.rank })
    .from(tasks)
    .where(and(siblings, gt(tasks.rank, neighbour.rank)))
    .orderBy(asc(tasks.rank), asc(tasks.id))
    .limit(1)
  return rankBetween(neighbour.rank, next?.rank ?? null)
}

/** What is copied of the tasks that a delete takes, `gone` being `any` of their ids. */
const rowsOfTasks = (gone: SQL) => ({
  rows: [
    { table: 'tasks', where: sql`t.id = ${gone}` },
    { table: 'task_dependencies', where: sql`(t.blocker_id = ${gone} or t.blocked_id = ${gone})` },
  ],
  // The occurrence before one of these points at it as the next it made.
  changed: [
    {
      table: 'tasks',
      where: sql`t.next_id = ${gone} and not t.id = ${gone}`,
      now: { next_id: null },
    },
  ],
})

/**
 * Deletes a task and everything under it: each node leaves a tombstone that
 * says where it was, and the rows go with their log, relations and resources. A finished task is
 * history in the review; deleting one takes it out of that history too. A repeating one deleted
 * with `series: 'keep'` is skipped rather than ended: its next is made first, as if it were done.
 */
export async function deleteTask(
  db: Db,
  ctx: Actor,
  id: TaskId,
  opts: { series: 'keep' | 'stop'; cal: Calendar; untouched?: boolean },
): Promise<DeletedResponse['undo']> {
  return db.transaction(async (tx) => {
    await lockDeletions(tx, ctx.workspaceId)
    await lockTaskTree(tx, ctx.workspaceId)
    const task = await lockTask(tx, ctx.workspaceId, id)
    if (opts.untouched) await assertUntouched(tx, ctx, id)
    const next = opts.series === 'keep' ? await comeRound(tx, ctx, task, opts.cal) : null
    const graves = await subtreeGraves(tx, ctx.workspaceId, [task.id])
    const gone = sql`any(${sql.param(graves.map((g) => g.id))}::uuid[])`
    const [root] = graves as [Grave, ...Grave[]]
    const place = root.place!
    const undo = await bury(tx, ctx, graves, {
      type: 'task',
      id: task.id,
      title: task.title,
      facts: {
        in: task.parentId
          ? { type: 'task', id: task.parentId, title: place.path!.at(-1)! }
          : { type: 'project', id: task.projectId, title: place.projectName! },
        tasks: graves.length - 1,
      },
      ...rowsOfTasks(gone),
      made: next
        ? [
            { table: 'tasks', where: sql`t.id = ${next}` },
            { table: 'resources', where: sql`t.owner_type = 'task' and t.owner_id = ${next}` },
          ]
        : [],
    })
    await tx.execute(sql`delete from tasks where id = ${gone}`)
    await settleAncestors(tx, ctx, task.parentId, { removed: true })
    return undo
  })
}

const graveRow = z.object({
  id: taskId,
  parentId: taskId.nullable(),
  title: z.string(),
  projectId: projectId,
  projectName: z.string(),
  depth: z.number().int(),
})

/**
 * The tombstones of these tasks and every live task under them, deepest last, each placed by its
 * project, its parent and the titles above it (ancestors outside the subtree included).
 */
export async function subtreeGraves(
  q: Queryable,
  workspaceId: WorkspaceId,
  rootIds: readonly TaskId[],
): Promise<Grave[]> {
  if (rootIds.length === 0) return []
  const roots = sql.join(
    rootIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const result = await q.execute(sql`
    with recursive subtree(id, depth) as (
      select id, 0 from tasks where id in (${roots}) and deleted_at is null
      union
      select t.id, s.depth + 1 from tasks t join subtree s on t.parent_id = s.id
      where t.deleted_at is null
    ),
    above(id, parent_id, title) as (
      select a.id, a.parent_id, a.title from tasks a
      where a.id in (select parent_id from tasks where id in (${roots}))
      union
      select a.id, a.parent_id, a.title from tasks a join above on a.id = above.parent_id
    )
    select t.id, t.parent_id as "parentId", t.title, t.project_id as "projectId",
           p.name as "projectName", s.depth
    from subtree s
    join tasks t on t.id = s.id
    join projects p on p.id = t.project_id
    where ${scoped(tasks, workspaceId, 't')}
    union all
    select a.id, a.parent_id, a.title, null, '', -1 from above a
    order by depth
  `)
  const rows = rowsOf(result, graveRow.extend({ projectId: projectId.nullable() }))
  const titleOf = new Map(rows.map((r) => [r.id, r]))
  const pathOf = (parentId: TaskId | null): string[] => {
    const path: string[] = []
    for (let at = parentId; at; at = titleOf.get(at)?.parentId ?? null) {
      path.unshift(titleOf.get(at)!.title)
    }
    return path
  }
  return rows
    .filter((r) => r.depth >= 0)
    .map((r) => ({
      type: 'task',
      id: r.id,
      title: r.title,
      place: {
        projectId: r.projectId,
        projectName: r.projectName,
        parentType: r.parentId ? 'task' : null,
        parentId: r.parentId,
        path: pathOf(r.parentId),
      },
    }))
}

/** The tombstones of every task in a project, for the project's own deletion. */
const projectGraves = async (
  tx: Tx,
  workspaceId: WorkspaceId,
  projectId: ProjectId,
): Promise<Grave[]> => {
  const roots = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      within(scoped(tasks, workspaceId), eq(tasks.projectId, projectId), isNull(tasks.parentId)),
    )
  return subtreeGraves(
    tx,
    workspaceId,
    roots.map((r) => r.id),
  )
}

const inProject = (id: ProjectId) => sql`any(array(select id from tasks where project_id = ${id}))`

/** The tasks of a deleted project go with it, and come back with it. */
export const goesWithProject: GoesWithProject = {
  lock: lockTaskTree,
  graves: projectGraves,
  rows: (id) => rowsOfTasks(inProject(id)).rows,
  changed: (id) => rowsOfTasks(inProject(id)).changed,
}

/** `blockedId` waits for `blockerId`. */
type Edge = { blockedId: TaskId; blockerId: TaskId }

/**
 * Would `blocker -> blocked` close a loop, i.e. is `blocked` already upstream of `blocker`?
 * `union` keeps a diamond from being walked once per path. The walk goes through live tasks only,
 * as the reads do: a deleted task's edges stay stored but hold nobody up.
 */
export async function wouldCycle(
  q: Queryable,
  workspaceId: WorkspaceId,
  { blockedId, blockerId }: Edge,
): Promise<boolean> {
  const rows = await q.execute(sql`
    with recursive upstream(id) as (
      select ${blockerId}::uuid
      union
      select d.blocker_id
      from task_dependencies d
      join upstream u on u.id = d.blocked_id
      join tasks t on t.id = d.blocker_id
      join projects p on p.id = t.project_id
      where ${scoped(taskDependencies, workspaceId, 'd')}
        and ${visibleTasks(workspaceId, { task: 't', project: 'p' })}
    )
    select 1 from upstream where id = ${blockedId}::uuid
  `)
  return rows.rows.length > 0
}

/**
 * Records that `blockedId` waits for `blockerId`; "blocked" itself is derived when read. Asking
 * twice is not an error and logs once.
 */
export async function addDependency(
  db: Queryable,
  ctx: Actor,
  { blockedId, blockerId }: Edge,
): Promise<void> {
  if (blockedId === blockerId) throw new DependencyCycleError()
  await db.transaction(async (tx) => {
    // The loop check is read-then-write: two opposite adds must not both pass it.
    await lockTaskTree(tx, ctx.workspaceId)
    // A foreign id reads as not found, never as a refusal that confirms it exists.
    await getTask(tx, ctx.workspaceId, blockedId)
    const blocker = await getTask(tx, ctx.workspaceId, blockerId)
    if (await wouldCycle(tx, ctx.workspaceId, { blockedId, blockerId }))
      throw new DependencyCycleError()

    const added = await tx
      .insert(taskDependencies)
      .values({ blockerId, blockedId, workspaceId: ctx.workspaceId, createdAt: ctx.now })
      .onConflictDoNothing()
      .returning({ blockerId: taskDependencies.blockerId })
    if (added.length === 0) return
    // Its title as it was, so the timeline names it without reading it again.
    await taskLog(tx, ctx).append(blockedId, 'dependency_added', {
      blockerId,
      title: blocker.title,
    })
  })
}

/**
 * Forgets that `blockedId` waits for `blockerId`. Also idempotent: an edge that is not there is
 * already gone, but a task that is not there has no edges to ask about.
 */
export async function removeDependency(
  db: Queryable,
  ctx: Actor,
  { blockedId, blockerId }: Edge,
): Promise<void> {
  await db.transaction(async (tx) => {
    await getTask(tx, ctx.workspaceId, blockedId)
    const removed = await tx
      .delete(taskDependencies)
      .where(
        within(
          scoped(taskDependencies, ctx.workspaceId),
          eq(taskDependencies.blockedId, blockedId),
          eq(taskDependencies.blockerId, blockerId),
        ),
      )
      .returning({ blockerId: taskDependencies.blockerId })
    if (removed.length === 0) return
    // Named as it is now, if it is still there to be named.
    const [blocker] = await tx
      .select({ title: tasks.title })
      .from(tasks)
      .where(within(scoped(tasks, ctx.workspaceId), eq(tasks.id, blockerId)))
    await taskLog(tx, ctx).append(blockedId, 'dependency_removed', {
      blockerId,
      ...(blocker ? { title: blocker.title } : {}),
    })
  })
}

/** "Keep" for an untouched leaf: off the list for eight weeks, with nothing logged. */
export async function keepTask(db: Db, ctx: Actor, id: TaskId): Promise<void> {
  await db.transaction(async (tx) => {
    await lockTask(tx, ctx.workspaceId, id)
    await tx.update(tasks).set({ keptAt: ctx.now }).where(eq(tasks.id, id))
  })
}

/**
 * A repeating task opened again takes back the next one it made when done or cancelled, as long
 * as that one is untouched: still to do, with nothing in its log but its making, no reminder, and
 * the repeat it was made with (neither of those two is logged). One somebody has worked on stays,
 * and the task stays linked to it, so being done again makes no second. Answers whether the next
 * one went.
 */
export async function takeBackNext(tx: Tx, ctx: Actor, row: Task, cal: Calendar): Promise<boolean> {
  if (row.nextId === null) return false
  const [next] = await tx.select().from(tasks).where(eq(tasks.id, row.nextId)).for('update')
  if (!next || next.status !== 'todo' || next.deletedAt !== null) return false
  // What its own notes mention is logged as it is made, and that its person left the team is logged
  // on it too: neither is somebody working on it.
  const [{ n }] = rowsOf(
    await tx.execute(sql`
      select count(*)::int as n from events ev
      where ev.object_type = 'task' and ev.object_id = ${next.id} and ev.type <> 'created'
        and not (ev.type = 'relation_added' and ev.payload ->> 'origin' = 'mention'
          and ev.occurred_at = ${next.createdAt.toISOString()}::timestamptz)
        and not ${isPersonLeftSql('ev')}`),
    z.object({ n: z.number() }),
  ) as [{ n: number }]
  if (n !== 0 || (await childStatuses(tx, next.id)).length > 0) return false
  if (await isReminded(tx, ctx, { type: 'task', id: next.id })) return false
  if (!repeatsAsMade(row, next, cal)) return false
  // Another series' later one may link to it in place of this task: that link comes back.
  await moveLaterLinks(tx, ctx, next, { type: 'task', id: row.id })
  const graves = await subtreeGraves(tx, ctx.workspaceId, [next.id])
  await bury(tx, ctx, graves)
  await tx.execute(sql`delete from tasks where id = ${next.id}`)
  await settleAncestors(tx, ctx, next.parentId, { removed: true })
  return true
}
