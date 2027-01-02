import { ifStill } from '../../../platform/http/ifStill'
import { isOffline, OFFLINE_WHY, offlineRefusal } from '../../../platform/http/online'
import { refusalText } from '../../../platform/http/retry'
import { nearDay, weekdayDay } from '../../../platform/time/dates'
import { useUndo, type Undoable } from '../../../platform/ui/undo'
import {
  type ReadyTaskResponse,
  type TaskStatus,
  type TaskResponse,
  type TodayTaskResponse,
  type UpdateTaskBody,
  type TaskId,
  type Who,
} from '@ctws/contracts'
import { nextRepeatDay } from '@ctws/core'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import { personInside } from '../../../shell/teams'
import { useGroupAction } from './useGroupAction'
import { useUndoOfOne } from './useLeftAsIs'
import { markFresh } from '../logic/freshNext'
import { repeatBase } from '../logic/repeat'
import { nextKeptWords } from '../logic/groupWords'
import { tasksWord } from '../logic/tasksWord'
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
type Shown = Dates & {
  stageId?: TaskResponse['stageId']
  title?: string
  assignee?: Who | null
  isNewToMe?: boolean
}
/** A task as a list holds it: Today's rows carry no stage. */
type Held = {
  title: string
  status: TaskStatus
  scheduledOn: string | null
  dueAt: string | null
  stageId?: TaskResponse['stageId']
  repeat: TaskResponse['repeat']
  nextId: TaskResponse['nextId']
  assignee: Who | null
}

/**
 * One change to one task, as it is sent, and what it offered, offered again when a Retry goes
 * through.
 */
type Edit = {
  id: TaskId
  body: UpdateTaskBody
  /** Whose it is to be, as the rows show a person: the body has only the id. */
  assignee?: Who | null
  undo?: Undoable | undefined
  /** What asked says itself that it failed. */
  quiet?: boolean
}

/** Of a change, the fields that its Undo gives back. */
const only = (body: UpdateTaskBody, back: Dates & Pick<Shown, 'stageId'>): UpdateTaskBody =>
  Object.fromEntries(Object.entries(body).filter(([field]) => field in back))

type Heard = 'onShown' | 'onFailed' | 'onSettled'
type Hears = (id: TaskId, body: UpdateTaskBody) => void

/**
 * One-click edits from a list row. The row changes at once and the save follows; one that fails
 * puts the row back and says so, with Retry. A change of status, stage or dates can be undone; the
 * server still decides the segment a row belongs in, read again after the save.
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
  const group = useGroupAction()
  const undoOfOne = useUndoOfOne()
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const me = useMe().data?.id

  /** No read on its way overwrites what is shown at once. */
  const still = async (ids: readonly TaskId[]) => {
    for (const queryKey of [taskKeys.lists, taskKeys.todays, READY, ...ids.map(taskKeys.one)])
      await qc.cancelQueries({ queryKey })
  }

  /** The change as the lists show it at once; the rollups wait for the refetch. */
  const show = ({ id, body, assignee }: Edit) => {
    onShown?.(id, body)
    const status = body.status
    const shown: Shown = {}
    if (body.scheduledOn !== undefined) shown.scheduledOn = body.scheduledOn
    if (body.dueAt !== undefined) shown.dueAt = body.dueAt
    if (body.stageId !== undefined) shown.stageId = body.stageId
    if (body.title !== undefined) shown.title = body.title
    if (assignee !== undefined) {
      shown.assignee = assignee
      // What the reader gives away or takes is no news to them.
      shown.isNewToMe = false
      qc.setQueriesData<ReadyTaskResponse[]>({ queryKey: READY }, (old) =>
        old?.map((t) => (t.id === id ? { ...t, assignee, isNewToMe: false } : t)),
      )
    }
    if (Object.keys(shown).length > 0) {
      qc.setQueriesData<ProjectTasks>({ queryKey: taskKeys.lists }, (old) =>
        old ? { ...old, tasks: old.tasks.map((t) => (t.id === id ? { ...t, ...shown } : t)) } : old,
      )
      // Today's rows carry no stage; the title and dates they do.
      const { stageId: _stage, ...onToday } = shown
      qc.setQueriesData<TodayTasks>({ queryKey: taskKeys.todays }, (old) =>
        old?.map((t) => (t.id === id ? { ...t, ...onToday } : t)),
      )
    }
    if (body.scheduledOn !== undefined) showPlan(id, body.scheduledOn)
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
  }

  /** Planned from Ready to start, it goes from there to that day's list at once. */
  const showPlan = (id: TaskId, scheduledOn: string | null) => {
    const lists = qc.getQueriesData<ReadyTaskResponse[]>({ queryKey: READY })
    const ready = lists.flatMap(([, rows]) => rows ?? []).find((t) => t.id === id)
    qc.setQueriesData<ReadyTaskResponse[]>({ queryKey: READY }, (old) =>
      old?.map((t) => (t.id === id ? { ...t, scheduledOn } : t)),
    )
    if (!ready || !scheduledOn) return
    qc.setQueryData<TodayTasks>(taskKeys.today(scheduledOn), (old) =>
      !old || old.some((t) => t.id === id)
        ? old
        : [
            ...old,
            {
              ...ready,
              scheduledOn,
              segment: 'today',
              parentTitle: ready.path.at(-1)?.title ?? null,
              blockedBy: [],
              children: null,
            },
          ],
    )
  }

  const run = useMutation({
    mutationFn: async ({ id, body }: Edit) => {
      const task = await patchTask(id, body)
      // A repeating task finished made its next one: it is tinted where it appears.
      if (body.status && isFinished(body.status) && task.nextId) markFresh(task.nextId)
      return task
    },
    onMutate: async (edit) => {
      await still([edit.id])
      const tasks = qc.getQueriesData<ProjectTasks>({ queryKey: taskKeys.lists })
      const today = qc.getQueriesData<TodayTasks>({ queryKey: taskKeys.todays })
      const one = qc.getQueriesData<TaskResponse>({ queryKey: taskKeys.one(edit.id) })
      const ready = qc.getQueriesData<(Held & { id: TaskId })[]>({ queryKey: READY })
      show(edit)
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
      if (vars.quiet) return
      say.failed(() => {
        run.mutateAsync(vars).then(
          () => vars.undo && say.offer(vars.undo),
          // A second failure says so itself, above.
          () => {},
        )
      }, refusalText(e))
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
  const send = (edit: Edit) =>
    isOffline() ? Promise.reject(offlineRefusal()) : run.mutateAsync(edit)
  const takeBack = (id: TaskId, title: string, body: UpdateTaskBody, was?: Who | null) =>
    undoOfOne({ id, title }, () =>
      send({ id, body, quiet: true, ...(was !== undefined && { assignee: was }) }),
    )
  /** `after` follows though the row that asked is gone from its list by then. */
  const change = (edit: Edit, after: (() => void) | undefined) => {
    run
      .mutateAsync(edit)
      .catch(() => {})
      .finally(after)
    if (edit.undo) say.offer(edit.undo)
  }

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
  /** What the change takes away of what is known of the task: what an Undo gives back. */
  const backOf = (id: TaskId, body: UpdateTaskBody) => {
    const was = held(id)
    const back: Dates & Pick<Shown, 'stageId'> = {}
    if (!was) return back
    if (body.scheduledOn !== undefined) back.scheduledOn = was.scheduledOn
    if (body.dueAt !== undefined) back.dueAt = was.dueAt
    if (body.stageId !== undefined && was.stageId !== undefined && was.stageId !== body.stageId)
      back.stageId = was.stageId
    return back
  }
  /** The next one of a repeating task, said as it is finished: it comes back on another day. */
  const comesBack = (task: Held): string => {
    const base = repeatBase(task, timeZone)
    if (!task.repeat || !base || task.nextId !== null) return ''
    const next = nextRepeatDay(task.repeat, { anchor: base.day, today, doneOn: today })
    if (next === null) return ''
    const near = nearDay(next, today)?.toLocaleLowerCase()
    return `. It comes back ${near ?? `on ${weekdayDay(next, today)}`}.`
  }

  const set = (id: TaskId, status: TaskStatus, after?: () => void) => {
    if (refusedOffline(id, { status })) return after?.()
    const task = held(id)
    const was = task?.status
    const finishing = isFinished(status) && was !== undefined && !isFinished(was)
    if (finishing) before.set(id, was === 'in_progress' ? 'in_progress' : 'todo')
    const undo: Undoable | undefined =
      was && was !== status
        ? {
            said: finishing
              ? `${status === 'done' ? 'Done' : 'Cancelled'}${comesBack(task!)}`
              : 'Status changed',
            undo: async () => {
              before.delete(id)
              const title = task!.title
              const back = await takeBack(id, title, { status: was, ...ifStill({ status }) })
              if (back?.nextKept) say.note(nextKeptWords([{ title, by: back.nextKept.by }]))
            },
          }
        : undefined
    change({ id, body: { status }, undo }, after)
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
    /** A title written where it is read: how it went is heard by whoever asked, Undo offered here. */
    rename: async (id: TaskId, title: string) => {
      const was = held(id)?.title
      await run.mutateAsync({ id, body: { title }, quiet: true })
      if (was && was !== title)
        say.offer({
          said: 'Renamed',
          undo: () => takeBack(id, title, { title: was, ...ifStill({ title }) }),
        })
    },
    patch: (id: TaskId, body: Omit<UpdateTaskBody, 'title'>, after?: () => void) => {
      if (refusedOffline(id, body)) return after?.()
      const back = backOf(id, body)
      const title = held(id)?.title ?? ''
      const undo: Undoable | undefined =
        Object.keys(back).length > 0
          ? {
              said:
                back.stageId !== undefined
                  ? 'Stage changed'
                  : body.scheduledOn === undefined
                    ? 'Due day changed'
                    : 'Plan changed',
              undo: () => takeBack(id, title, { ...back, ...ifStill(only(body, back)) }),
            }
          : undefined
      change({ id, body, undo }, after)
    },
    /** To a member, or to nobody. */
    assign: (id: TaskId, to: Who | null) => {
      const assigneeId = to?.id ?? null
      if (refusedOffline(id, { assigneeId })) return
      const was = held(id)
      const from = was?.assignee ?? null
      const undo: Undoable | undefined =
        was && from?.id !== to?.id
          ? {
              said: to ? `Assigned to ${personInside(to, me)}` : 'No person now',
              undo: () =>
                takeBack(
                  id,
                  was.title,
                  { assigneeId: from?.id ?? null, ...ifStill({ assigneeId }) },
                  from,
                ),
            }
          : undefined
      change({ id, body: { assigneeId }, assignee: to, undo }, undefined)
    },
    /** One plan for several tasks: one action, with one Undo for all of it. */
    planAll: async (
      ids: readonly TaskId[],
      scheduledOn: string,
      today: string,
      after?: () => void,
    ) => {
      const [first] = ids
      if (!first || refusedOffline(first, { scheduledOn })) return after?.()
      const planned = ids.filter((id) => held(id)?.scheduledOn !== scheduledOn)
      const was = new Map(planned.map((id) => [id, backOf(id, { scheduledOn })]))
      await still(planned)
      for (const id of planned) show({ id, body: { scheduledOn } })
      const near = nearDay(scheduledOn, today)?.toLocaleLowerCase()
      const members = planned.map((id) => ({
        id,
        title: held(id)?.title ?? '',
        write: () => patchTask(id, { scheduledOn }),
        isAsGiven: (t: TaskResponse) => t.scheduledOn === scheduledOn,
        back: () => patchTask(id, { ...was.get(id)!, ...ifStill({ scheduledOn }) }),
      }))
      await group(
        members,
        `${tasksWord(planned.length)} planned for ${near ?? weekdayDay(scheduledOn, today)}`,
        ({ failed }) => {
          for (const { id } of failed) show({ id, body: was.get(id)! })
        },
      )
      after?.()
    },
  }
}
