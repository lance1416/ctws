import { problemText } from '../../../../platform/http/api'
import { type ProjectId, type TaskId, type TaskResponse } from '@ctws/contracts'
import { useState } from 'react'
import { useRefresh } from '../../../../shell/registry'
import { moveTask, patchTask, taskKeys } from '../../api'
import { useUndo } from '../../../../platform/ui/undo'
import { useTakeBack, type Step } from '../../hooks/useTakeBack'
import { placeOf, stagesUnder } from '../../logic/tree/applyMove'
import { finishPlan, topmost } from '../../logic/tree/bulk'

/** Said where Done is asked of a task with subtasks. */
export const DERIVED_STATUS = 'A task with subtasks takes its status from them'

/**
 * The rows Shift+click has picked. Bulk actions go one request at a time and each id leaves the
 * selection as it succeeds, so after a failure what is still selected is what is left to do. What
 * was done has one Undo at the foot.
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
  const refresh = useRefresh()
  const say = useUndo()
  const takeBack = useTakeBack()
  const [picked, setSelected] = useState<ReadonlySet<TaskId>>(() => new Set())
  const onScreen = new Set(visible)
  const selected: ReadonlySet<TaskId> = new Set([...picked].filter((id) => onScreen.has(id)))
  const [busy, setBusy] = useState(false)

  /** `follow` are finished once `ids` are, with no request of their own. */
  const runOverSelection = async (
    act: (id: TaskId) => Promise<unknown>,
    ids: Iterable<TaskId> = selected,
    follow: readonly TaskId[] = [],
    settle?: (done: ReadonlySet<TaskId>) => void,
  ) => {
    setBusy(true)
    const asked = [...ids]
    const done = new Set<TaskId>()
    try {
      for (const id of asked) {
        await act(id)
        done.add(id)
      }
      for (const id of follow) done.add(id)
    } catch (e) {
      const left = asked.length - done.size
      onError(`${problemText(e) ?? 'That didn’t work'} (${left} left undone)`)
    } finally {
      setSelected((prev) => new Set([...prev].filter((id) => onScreen.has(id) && !done.has(id))))
      setBusy(false)
      settle?.(done)
      await refresh(['task'], [taskKeys.list(projectId)])
    }
  }

  /** Says what was done of `asked`, with the way back for as many. */
  const offer = (said: string, back: Step[]) => {
    if (back.length > 0) say.offer({ said, undo: takeBack(back) })
  }

  return {
    selected,
    busy,
    toggle: (id: TaskId) =>
      setSelected((prev) => {
        const next = new Set([...prev].filter((p) => onScreen.has(p)))
        if (!next.delete(id)) next.add(id)
        return next
      }),
    clear: () => setSelected(new Set()),
    // The rows that really finished stay on screen, as a single one does.
    finish: async () => {
      const { mark, follow, held } = finishPlan(tasks, [...selected])
      // Said before the requests, so that a failure's own words take its place.
      onError(held.length > 0 ? DERIVED_STATUS : null)
      await runOverSelection(
        (id) => patchTask(id, { status: 'done' }),
        mark,
        follow,
        (done) => {
          onFinished(done)
          const back = tasks.filter((t) => done.has(t.id) && mark.includes(t.id))
          offer(
            back.length === 1 ? 'Done' : `${back.length} done`,
            back.map((t) => ({ id: t.id, body: { status: t.status } })),
          )
        },
      )
    },
    // To the other project's root, each with what is under it.
    moveTo: (to: { id: ProjectId; name: string }) => {
      // In the tree's order, whatever order they were picked in.
      const top = topmost(
        tasks,
        visible.filter((id) => selected.has(id)),
      )
      const under = [...selected].filter((id) => !top.includes(id))
      return runOverSelection(
        (id) => moveTask(id, { projectId: to.id, parentId: null }),
        top,
        under,
        (done) => {
          const moved = new Set(top.filter((id) => done.has(id)))
          offer(
            moved.size === 1 ? `Moved to ${to.name}` : `${moved.size} moved to ${to.name}`,
            [...moved].reverse().flatMap((id): Step[] => {
              const place = placeOf(tasks, id, projectId, moved)
              return place ? [{ id, to: place }, ...stagesUnder(tasks, id)] : []
            }),
          )
        },
      )
    },
  }
}
