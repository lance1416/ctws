import {
  type ChangedTaskResponse,
  type MadeTaskResponse,
  type TaskId,
  type TaskPosition,
  type TaskResponse,
  type TaskStatus,
  type UpdateTaskBody,
} from '@ctws/contracts'
import { derivedStatus } from '@ctws/core'
import { byRank } from '@ctws/core/rank'
import { ifStill } from '../../../../platform/http/ifStill'

/**
 * The optimistic result of a move: stand-in ranks that hold the dropped order until the refetch
 * brings the server's. They are never sent anywhere.
 */
export function applyMove(old: TaskResponse[], id: TaskId, body: TaskPosition): TaskResponse[] {
  const moved = old.find((t) => t.id === id)
  if (!moved) return old
  const siblings = old.filter((t) => t.parentId === body.parentId && t.id !== id).sort(byRank)
  let at = siblings.length
  if (body.beforeId)
    at = Math.max(
      siblings.findIndex((t) => t.id === body.beforeId),
      0,
    )
  else if (body.afterId) at = siblings.findIndex((t) => t.id === body.afterId) + 1
  const ordered = [...siblings.slice(0, at), moved, ...siblings.slice(at)]
  const rankOf = new Map(ordered.map((t, i) => [t.id, String(i).padStart(8, '0')]))
  return old.map((t) =>
    t.id === id
      ? { ...t, parentId: body.parentId, rank: rankOf.get(id)! }
      : rankOf.has(t.id)
        ? { ...t, rank: rankOf.get(t.id)! }
        : t,
  )
}

/**
 * Where a task stands now, as a move would name it: under its parent, before the sibling after
 * it, or after the one before it when it is last. A move to here puts it back. Of several moved
 * together, those not back yet (`others`) are not there to stand beside.
 */
export function placeOf(
  tasks: readonly TaskResponse[],
  id: TaskId,
  projectId: TaskPosition['projectId'],
  others: ReadonlySet<TaskId> = new Set(),
): TaskPosition | null {
  const task = tasks.find((t) => t.id === id)
  if (!task) return null
  const siblings = tasks.filter((t) => t.parentId === task.parentId).sort(byRank)
  const at = siblings.findIndex((t) => t.id === id)
  const place: TaskPosition = { projectId, parentId: task.parentId }
  const next = siblings.slice(at + 1).find((t) => !others.has(t.id))
  const previous = siblings.slice(0, at).findLast((t) => !others.has(t.id))
  if (next) place.beforeId = next.id
  else if (previous) place.afterId = previous.id
  return place
}

/**
 * What another project does not keep of a moved task and all under it, as the writes that give it
 * back: the stages, which are the project's own.
 */
export function stagesUnder(
  tasks: readonly TaskResponse[],
  id: TaskId,
): { id: TaskId; body: UpdateTaskBody }[] {
  const root = tasks.find((t) => t.id === id)
  if (!root) return []
  const out = root.stageId ? [{ id, body: { stageId: root.stageId } }] : []
  return [
    ...out,
    ...tasks.filter((t) => t.parentId === id).flatMap((t) => stagesUnder(tasks, t.id)),
  ]
}

/**
 * The same as the move found them, where its answer says it: the page's own (`shown`) may be older.
 * Sent again after a lost answer, it found the task where it had put it, and says nothing of them.
 */
export function stagesLost(
  { projectId, replaced }: ChangedTaskResponse,
  shown: ReturnType<typeof stagesUnder>,
): ReturnType<typeof stagesUnder> {
  if (!replaced || replaced.projectId === projectId) return shown
  return (replaced.stages ?? []).map(({ id, stageId }) => ({ id, body: { stageId } }))
}

/**
 * What a leaf loses when a move gives it its first subtask, as the write that gives it back once
 * the move is undone: a parent takes its status from its subtasks and holds no plan.
 */
export function ownBefore(
  tasks: readonly TaskResponse[],
  parentId: TaskId | null,
): { id: TaskId; body: Pick<TaskResponse, 'status' | 'scheduledOn'> } | null {
  const parent = tasks.find((t) => t.id === parentId)
  if (!parent || tasks.some((t) => t.parentId === parent.id)) return null
  return { id: parent.id, body: { status: parent.status, scheduledOn: parent.scheduledOn } }
}

/** What that leaf is once its only subtask, of status `child`, has gone again. */
const leftBy = (child: TaskStatus): Pick<TaskResponse, 'status' | 'scheduledOn'> => ({
  status: derivedStatus([child])!,
  scheduledOn: null,
})

/**
 * The write that gives that leaf its own back, once the Undo has taken its subtask away: as the
 * server had it, else as the page did (`lost`).
 */
export function giveBack(
  made: Pick<MadeTaskResponse, 'status' | 'replaced'>,
  lost: ReturnType<typeof ownBefore>,
): { id: TaskId; body: UpdateTaskBody } | null {
  const own = made.replaced?.parent
  if (!own && !lost) return null
  const { id, ...body } = own ?? { id: lost!.id, ...lost!.body }
  return { id, body: { ...body, ...ifStill(leftBy(made.status)) } }
}

const WAS: Partial<Record<TaskStatus, string>> = {
  in_progress: 'in progress',
  backlog: 'in the backlog',
  done: 'done',
  cancelled: 'cancelled',
}

/**
 * What its first subtask, of status `child`, takes from a task, so that it does not go unsaid:
 * "“Pack the books” is no longer in progress". Null when it takes nothing.
 */
export function lostWords(
  tasks: readonly TaskResponse[],
  parentId: TaskId | null,
  child: TaskStatus,
): string | null {
  const lost = ownBefore(tasks, parentId)
  if (!lost) return null
  const { status, scheduledOn } = lost.body
  const was = [status !== child && WAS[status], scheduledOn !== null && 'planned'].filter(Boolean)
  if (was.length === 0) return null
  return `“${tasks.find((t) => t.id === lost.id)!.title}” is no longer ${was.join(' or ')}`
}
