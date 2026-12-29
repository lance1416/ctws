import { problemText } from '../../../../platform/http/api'
import {
  idFrom,
  MAX_TASK_DEPTH,
  NEW_TASK_STATUS,
  taskId,
  type ProjectId,
  type TaskId,
} from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { makeOnce } from '../../../../platform/forms/saves'
import { useRefresh } from '../../../../shell/registry'
import { useUndo } from '../../../../platform/ui/undo'
import { createTask, deleteTask, patchTask, projectTasksQuery, taskKeys } from '../../api'
import { lostWords, ownBefore } from '../../logic/tree/applyMove'
import type { FlatRow } from '../../logic/tree/flatten'

/**
 * The inline new row, at the end of a parent's children, where the server appends. A refusal with
 * no row to sit beside goes to the tree's banner through `onRefuse`.
 */
export function useInlineAdd({
  projectId,
  unfold,
  onRefuse,
  focus,
}: {
  projectId: ProjectId
  unfold: (ids: readonly TaskId[]) => void
  onRefuse: (message: string | null) => void
  /** Puts focus on a row's handle. */
  focus: (id: TaskId) => void
}) {
  const refresh = useRefresh()
  const qc = useQueryClient()
  const say = useUndo()
  // The parent whose children it appends to (null: the root level), and the row whose handle
  // takes focus back when it is cancelled.
  const [adding, setAdding] = useState<{ parentId: TaskId | null; from: TaskId } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  /** What this line has asked to be made: sent again after a failure, it is not made twice. */
  const asked = useRef({ ids: {} })

  /** Opens the input, unfolding the parent first so it, and what it creates, is on screen. */
  const start = (parentId: TaskId | null, from: TaskId) => {
    if (parentId) unfold([parentId])
    onRefuse(null)
    setError(null)
    asked.current = { ids: {} }
    setAdding({ parentId, from })
  }

  const addChild = (row: FlatRow) => {
    if (row.depth >= MAX_TASK_DEPTH) onRefuse('Too deep to add a subtask here')
    else start(row.id, row.id)
  }

  const commit = async (title: string) => {
    if (!adding || inFlight.current) return false
    inFlight.current = true
    try {
      const { parentId } = adding
      const before = qc.getQueryData(projectTasksQuery(projectId).queryKey)?.tasks ?? []
      const changed = lostWords(before, parentId, NEW_TASK_STATUS)
      const lost = ownBefore(before, parentId)
      const made = await makeOnce(asked.current)(
        'task',
        (id) => createTask({ id: idFrom(taskId, id), projectId, title, parentId }),
        (there) => patchTask(there.id, { title }),
      )
      asked.current = { ids: {} }
      // Only this list is waited for: the next Enter must not wait on unrelated refetches.
      await refresh(['task'], [taskKeys.list(projectId)])
      setError(null)
      let isGone = false
      if (changed && lost)
        say.offer({
          said: `Added. ${changed}`,
          undo: async () => {
            // Tried again after the second write failed, the first is done.
            if (!isGone) await deleteTask(made.id)
            isGone = true
            await patchTask(lost.id, lost.body)
            await refresh(['task'], [taskKeys.list(projectId)])
          },
        })
      return true
    } catch (e) {
      setError(problemText(e) ?? 'Couldn’t create. Press Enter to try again.')
      return false
    } finally {
      inFlight.current = false
    }
  }

  const cancel = (restoreFocus: boolean) => {
    const from = adding?.from
    setAdding(null)
    if (restoreFocus && from) queueMicrotask(() => focus(from))
  }

  return { adding, error, start, addChild, commit, cancel }
}
