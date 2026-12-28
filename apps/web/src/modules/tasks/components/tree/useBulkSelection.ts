import { problemText } from '../../../../platform/http/api'
import { type ProjectId, type TaskId, type TaskResponse } from '@ctws/contracts'
import { useState } from 'react'
import { useRefresh } from '../../../../shell/registry'
import { moveTask, patchTask, taskKeys } from '../../api'
import { finishPlan } from '../../logic/tree/bulk'

/** Said where Done is asked of a task with subtasks. */
export const DERIVED_STATUS = 'A task with subtasks takes its status from them'

/**
 * The rows Shift+click has picked. Bulk actions go one request at a time and each id leaves the
 * selection as it succeeds, so after a failure what is still selected is what is left to do.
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
      await runOverSelection((id) => patchTask(id, { status: 'done' }), mark, follow, onFinished)
    },
    // To the other project's root: keeping a parent would mean moving the parent too.
    moveTo: (toProjectId: ProjectId) =>
      runOverSelection((id) => moveTask(id, { projectId: toProjectId, parentId: null })),
  }
}
