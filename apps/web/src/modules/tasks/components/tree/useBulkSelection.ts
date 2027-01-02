import { problemText } from '../../../../platform/http/api'
import { ifStill, unlessOthers } from '../../../../platform/http/ifStill'
import { isOffline, OFFLINE_WHY } from '../../../../platform/http/online'
import { refusalText } from '../../../../platform/http/retry'
import { type ProjectId, type TaskId, type TaskResponse, type Who } from '@ctws/contracts'
import { useState } from 'react'
import { moveTask, patchTask } from '../../api'
import { useMe } from '../../../../shell/auth'
import { personInside } from '../../../../shell/teams'
import { useUndo } from '../../../../platform/ui/undo'
import { useGroupAction, type Member } from '../../hooks/useGroupAction'
import { placeOf, stagesLost, stagesUnder } from '../../logic/tree/applyMove'
import { finishPlan, topmost } from '../../logic/tree/bulk'
import { tasksWord } from '../../logic/tasksWord'

/** Said where Done is asked of a task with subtasks. */
export const DERIVED_STATUS = 'A task with subtasks takes its status from them'

/**
 * The rows Shift+click has picked. Bulk actions go one request at a time, and what was saved leaves
 * the selection, so after a failure what is still selected is what is left to do. The foot says how
 * many, with one Undo.
 */
export function useBulkSelection({
  projectId,
  tasks,
  visible,
  onFinished,
  onError,
}: {
  projectId: ProjectId
  /** The project's, to know which picked rows have subtasks. */
  tasks: readonly TaskResponse[]
  /** The rows on screen now. A picked row that is folded, moved or deleted away is not picked. */
  visible: readonly TaskId[]
  /** Given the ids that really finished. */
  onFinished: (done: ReadonlySet<TaskId>) => void
  /** What to say of the picked rows, or null for nothing. */
  onError: (message: string | null) => void
}) {
  const say = useUndo()
  const me = useMe().data?.id
  const group = useGroupAction()
  const [picked, setSelected] = useState<ReadonlySet<TaskId>>(() => new Set())
  const onScreen = new Set(visible)
  const selected: ReadonlySet<TaskId> = new Set([...picked].filter((id) => onScreen.has(id)))
  const [busy, setBusy] = useState(false)

  /** `follow` are finished once `members` are, with no request of their own. */
  const runOverSelection = async (
    members: readonly Member[],
    follow: readonly TaskId[],
    said: string,
    settle?: (done: ReadonlySet<TaskId>) => void,
  ) => {
    setBusy(true)
    await group(members, said, ({ failed, error }) => {
      const left = new Set(failed.map((m) => m.id))
      const done = new Set(members.map((m) => m.id).filter((id) => !left.has(id)))
      if (left.size === 0) for (const id of follow) done.add(id)
      // Refused, it says why here; the foot says how many.
      if (left.size > 0 && refusalText(error)) onError(problemText(error))
      setSelected((prev) => new Set([...prev].filter((id) => onScreen.has(id) && !done.has(id))))
      setBusy(false)
      settle?.(done)
    })
  }
  /** Offline, the group is not begun, and the foot says why. */
  const refusedOffline = () => {
    if (isOffline()) say.failed(() => {}, OFFLINE_WHY)
    return isOffline()
  }

  return {
    selected,
    busy,
    toggle: (id: TaskId) => {
      // What was said of the last action is not said of the next.
      onError(null)
      setSelected((prev) => {
        const next = new Set([...prev].filter((p) => onScreen.has(p)))
        if (!next.delete(id)) next.add(id)
        return next
      })
    },
    clear: () => {
      onError(null)
      setSelected(new Set())
    },
    // The rows that really finished stay on screen, as a single one does.
    finish: async () => {
      if (refusedOffline()) return
      const { mark, follow, held } = finishPlan(tasks, [...selected])
      // Said before the requests, so that a failure's own words take its place.
      onError(held.length > 0 ? DERIVED_STATUS : null)
      const open = tasks.filter((t) => mark.includes(t.id) && t.status !== 'done')
      await runOverSelection(
        open.map((t) => ({
          id: t.id,
          title: t.title,
          write: () => patchTask(t.id, { status: 'done' }),
          isAsGiven: (now) => now.status === 'done',
          back: () =>
            patchTask(t.id, { status: t.status, ...ifStill({ status: 'done' as const }) }),
        })),
        [...follow, ...mark],
        `${tasksWord(open.length)} done`,
        onFinished,
      )
    },
    // Each picked row, and none under it: a subtask keeps whose it is.
    assign: async (to: Who | null) => {
      if (refusedOffline()) return
      onError(null)
      const rows = visible.flatMap((id) => tasks.find((t) => selected.has(id) && t.id === id) ?? [])
      const assigneeId = to?.id ?? null
      const others = rows.filter((t) => (t.assignee?.id ?? null) !== assigneeId)
      if (others.length === 0) return setSelected(new Set())
      const many = tasksWord(others.length)
      await runOverSelection(
        others.map((t) => ({
          id: t.id,
          title: t.title,
          write: () => patchTask(t.id, { assigneeId }),
          isAsGiven: (now) => (now.assignee?.id ?? null) === assigneeId,
          back: () =>
            patchTask(t.id, { assigneeId: t.assignee?.id ?? null, ...ifStill({ assigneeId }) }),
        })),
        rows.map((t) => t.id),
        to
          ? `${many} assigned to ${personInside(to, me)}`
          : `${many} ${others.length === 1 ? 'has' : 'have'} no person now`,
      )
    },
    // To the other project's root, each with what is under it.
    moveTo: async (to: { id: ProjectId; name: string }) => {
      if (refusedOffline()) return
      onError(null)
      // In the tree's order, whatever order they were picked in.
      const top = topmost(
        tasks,
        visible.filter((id) => selected.has(id)),
      )
      await runOverSelection(
        top.map((id) => {
          let stages = stagesUnder(tasks, id)
          let isBack = false
          return {
            id,
            title: tasks.find((t) => t.id === id)?.title ?? '',
            write: async () => {
              stages = stagesLost(await moveTask(id, { projectId: to.id, parentId: null }), stages)
            },
            isAsGiven: (now) => now.projectId === to.id && now.parentId === null,
            back: async (away) => {
              const place = placeOf(tasks, id, projectId, away)
              if (!place) return
              if (!isBack)
                await moveTask(id, place, { projectId: to.id, parentId: null, stageId: null })
              isBack = true
              for (; stages[0]; stages.shift())
                await unlessOthers(
                  patchTask(stages[0].id, { ...stages[0].body, ...ifStill({ stageId: null }) }),
                )
            },
          }
        }),
        [...selected].filter((id) => !top.includes(id)),
        `${tasksWord(top.length)} moved to ${to.name}`,
      )
    },
  }
}
