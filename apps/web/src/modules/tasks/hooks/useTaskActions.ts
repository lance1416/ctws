import { isOffline, OFFLINE_WHY, offlineRefusal } from '../../../platform/http/online'
import { refusalText } from '../../../platform/http/retry'
import { useUndo, type Undoable } from '../../../platform/ui/undo'
import {
  type TaskStatus,
  type TaskResponse,
  type TodayTaskResponse,
  type UpdateTaskBody,
  type TaskId,
} from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { markFresh } from '../logic/freshNext'
import { isFinished, REOPEN, reopenedTo, type StatusMove } from '../logic/status'
import { patchTask, type ProjectTasks, ROW_WRITES, taskChanges, taskKeys } from '../api'

type TodayTasks = TodayTaskResponse[]
/** Today's Ready to start, whatever the day. */
const READY = ['tasks', 'ready'] as const

/**
 * What each task was when this client finished it, for this visit: what it comes back to, at once
 * and without asking. One finished elsewhere asks its change log.
 */
const before = new Map<TaskId, 'todo' | 'in_progress'>()

/** A task's dates as a list holds them, for taking a change of them back. */
type Dates = { scheduledOn?: string | null; dueAt?: string | null }
/** What a row shows of a patch at once: its dates, its stage, its title. */
type Shown = Dates & { stageId?: TaskResponse['stageId']; title?: string }
/** A task as a list holds it: Today's rows carry no stage. */
type Held = {
  title: string
  status: TaskStatus
  scheduledOn: string | null
  dueAt: string | null
  stageId?: TaskResponse['stageId']
}

type Heard = 'onShown' | 'onFailed' | 'onSettled'
type Hears = (id: TaskId, body: UpdateTaskBody) => void

/**
 * One-click edits from a list row. The row changes at once and the save follows; one that fails
 * puts the row back and says so, with Retry. A change of status, stage or dates can be undone; the server still decides the segment a row belongs in, read again after the save.
 * A list that shows more than the cache holds hears of each change, an Undo's too: `onShown` as it
 * is shown, `onFailed` as it is put back, `onSettled` once the lists have been read again.
 */
export function useTaskActions({
  onShown,
  onFailed,
  onSettled,
}: Partial<Record<Heard, Hears>> = {}) {
  const qc = useQueryClient()
  const say = useUndo()

  const run = useMutation({
    // `undo` is what the change offered, offered again when a Retry goes through.
    mutationFn: ({ id, body }: { id: TaskId; body: UpdateTaskBody; undo?: Undoable | undefined }) =>
      patchTask(id, body),
    onMutate: async ({ id, body }) => {
      await qc.cancelQueries({ queryKey: taskKeys.lists })
      await qc.cancelQueries({ queryKey: taskKeys.todays })
      await qc.cancelQueries({ queryKey: taskKeys.one(id) })
      await qc.cancelQueries({ queryKey: READY })
      const tasks = qc.getQueriesData<ProjectTasks>({ queryKey: taskKeys.lists })
      const today = qc.getQueriesData<TodayTasks>({ queryKey: taskKeys.todays })
      const one = qc.getQueriesData<TaskResponse>({ queryKey: taskKeys.one(id) })
      const ready = qc.getQueriesData<(Held & { id: TaskId })[]>({ queryKey: READY })
      onShown?.(id, body)
      const status = body.status
      const shown: Shown = {}
      if (body.scheduledOn !== undefined) shown.scheduledOn = body.scheduledOn
      if (body.dueAt !== undefined) shown.dueAt = body.dueAt
      if (body.stageId !== undefined) shown.stageId = body.stageId
      if (body.title !== undefined) shown.title = body.title
      if (Object.keys(shown).length > 0) {
        qc.setQueriesData<ProjectTasks>({ queryKey: taskKeys.lists }, (old) =>
          old
            ? { ...old, tasks: old.tasks.map((t) => (t.id === id ? { ...t, ...shown } : t)) }
            : old,
        )
        // Today's rows carry no stage; the title and dates they do.
        const { stageId: _stage, ...onToday } = shown
        qc.setQueriesData<TodayTasks>({ queryKey: taskKeys.todays }, (old) =>
          old?.map((t) => (t.id === id ? { ...t, ...onToday } : t)),
        )
      }
      // The task's own page, the inspector's, answers at once too.
      qc.setQueryData<TaskResponse>(taskKeys.one(id), (old) =>
        old ? { ...old, ...shown, ...(status ? { status } : {}) } : old,
      )
      if (status) {
        // The row answers at once; the rollups wait for the refetch.
        qc.setQueriesData<ProjectTasks>({ queryKey: taskKeys.lists }, (old) =>
          old ? { ...old, tasks: old.tasks.map((t) => (t.id === id ? { ...t, status } : t)) } : old,
        )
        qc.setQueriesData<TodayTasks>({ queryKey: taskKeys.todays }, (old) =>
          old
            ?.map((t) => (t.id === id ? { ...t, status } : t))
            // The list never holds finished work, so a finished row leaves at once.
            .filter((t) => !isFinished(t.status)),
        )
        // Ready to start is work not begun, less what Today lists: one started or finished leaves
        // it at once, or it would show there the moment Today lets it go.
        if (status !== 'todo')
          qc.setQueriesData<(Held & { id: TaskId })[]>({ queryKey: READY }, (old) =>
            old?.filter((t) => t.id !== id),
          )
      }
      return { tasks, today, one, ready }
    },
    onSettled: (_data, _error, { id, body }) => onSettled?.(id, body),
    onError: (e, vars, ctx) => {
      onFailed?.(vars.id, vars.body)
      for (const [key, data] of [
        ...(ctx?.tasks ?? []),
        ...(ctx?.today ?? []),
        ...(ctx?.one ?? []),
        ...(ctx?.ready ?? []),
      ]) {
        qc.setQueryData(key, data)
      }
      say.failed(() => {
        run.mutateAsync(vars).then(
          () => vars.undo && say.offer(vars.undo),
          // A second failure says so itself, above.
          () => {},
        )
      }, refusalText(e))
    },
    // A repeating task finished made its next one: it is tinted where it appears.
    onSuccess: (task, { body }) => {
      if (body.status && isFinished(body.status) && task.nextId) markFresh(task.nextId)
    },
    scope: ROW_WRITES,
    meta: { changes: ['task'], awaits: [taskKeys.all], ownsError: true },
  })

  // Offline, a change is not shown first and taken back: the foot says why, and nothing moves.
  const refusedOffline = (id: TaskId, body: UpdateTaskBody) => {
    if (!isOffline()) return false
    onFailed?.(id, body)
    say.failed(() => {}, OFFLINE_WHY)
    return true
  }
  const send = (vars: { id: TaskId; body: UpdateTaskBody }) =>
    isOffline() ? Promise.reject(offlineRefusal()) : run.mutateAsync(vars)

  /** The task as whichever list holds it has it now. */
  const held = (id: TaskId): Held | undefined => {
    for (const [, data] of qc.getQueriesData<ProjectTasks>({ queryKey: taskKeys.lists })) {
      const hit = data?.tasks.find((t) => t.id === id)
      if (hit) return hit
    }
    for (const key of [taskKeys.todays, READY, taskKeys.untouchedPlans] as const)
      for (const [, data] of qc.getQueriesData<(Held & { id: TaskId })[]>({ queryKey: key })) {
        const hit = data?.find((t) => t.id === id)
        if (hit) return hit
      }
    return qc.getQueryData<TaskResponse>(taskKeys.one(id))
  }
  const statusOf = (id: TaskId): TaskStatus | undefined => held(id)?.status

  const set = (id: TaskId, status: TaskStatus, after?: () => void) => {
    if (refusedOffline(id, { status })) return after?.()
    const was = statusOf(id)
    const finishing = isFinished(status) && was !== undefined && !isFinished(was)
    if (finishing) before.set(id, was === 'in_progress' ? 'in_progress' : 'todo')
    const undo: Undoable | undefined =
      was && was !== status
        ? {
            said: finishing ? (status === 'done' ? 'Done' : 'Cancelled') : 'Status changed',
            undo: () => {
              before.delete(id)
              return send({ id, body: { status: was } })
            },
          }
        : undefined
    run.mutate({ id, body: { status }, undo }, { onSettled: () => after?.() })
    if (undo) say.offer(undo)
  }

  return {
    /** A status, or `REOPEN`: back to what it was before it was finished, to do if unknown. */
    setStatus: (id: TaskId, move: StatusMove, after?: () => void) => {
      if (move !== REOPEN) return set(id, move, after)
      const known = before.get(id)
      before.delete(id)
      if (known) return set(id, known, after)
      void taskChanges(id)
        .catch(() => [])
        .then((changes) => set(id, reopenedTo(changes), after))
    },
    /** False when it was refused for being offline: nothing was sent, and nothing will be. */
    patch: (id: TaskId, body: UpdateTaskBody, after?: () => void): boolean => {
      if (refusedOffline(id, body)) {
        after?.()
        return false
      }
      const was = held(id)
      const back: Shown = {}
      if (was) {
        if (body.scheduledOn !== undefined) back.scheduledOn = was.scheduledOn
        if (body.dueAt !== undefined) back.dueAt = was.dueAt
        if (body.stageId !== undefined && was.stageId !== undefined && was.stageId !== body.stageId)
          back.stageId = was.stageId
        if (body.title !== undefined && was.title !== body.title) back.title = was.title
      }
      const undo: Undoable | undefined =
        Object.keys(back).length > 0
          ? {
              said:
                back.stageId !== undefined
                  ? 'Stage changed'
                  : back.title !== undefined
                    ? 'Renamed'
                    : body.scheduledOn === undefined
                      ? 'Deadline changed'
                      : 'Plan changed',
              undo: () => send({ id, body: back }),
            }
          : undefined
      run.mutate({ id, body, undo }, { onSettled: () => after?.() })
      if (undo) say.offer(undo)
      return true
    },
  }
}
