import type { TaskResponse } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNoteDrafts } from '../../../shell/notes'
import { useForgetRecent } from '../../../shell/search'
import { deleteTask, projectTasksQuery, taskKeys } from '../api'
import { repeatName } from '../logic/repeat'
import { WRITE_AWAITS } from '../api'
import { draftId } from './useTaskNotes'

const lower = (said: string) => said.charAt(0).toLowerCase() + said.slice(1)

/**
 * Deleting takes the subtree, so the question counts what is lost, read live because the page
 * behind may never have loaded this tree. `message` is null while counting.
 */
export function useDeleteTask(
  task: TaskResponse,
  today: string,
  /** Run once it is gone, even if what showed it has gone first (its read now answers 404). */
  onDeleted?: () => void,
) {
  const qc = useQueryClient()
  const [descendants, setDescendants] = useState<number | null>(null)
  const ask = async () => {
    setDescendants(null)
    try {
      const all = await qc.fetchQuery({ ...projectTasksQuery(task.projectId), staleTime: 0 })
      let count = 0
      let frontier = [task.id]
      while (frontier.length > 0) {
        const kids = all.tasks.filter((t) => t.parentId !== null && frontier.includes(t.parentId))
        count += kids.length
        frontier = kids.map((t) => t.id)
      }
      setDescendants(count)
    } catch {
      // Without the count the person would be confirming blind; say so and let them cancel.
      setDescendants(-1)
    }
  }
  const forget = useForgetRecent()
  const drafts = useNoteDrafts()
  const remove = useMutation({
    mutationFn: (series: 'keep' | 'stop' = 'stop') => deleteTask(task.id, series),
    meta: {
      changes: ['task'],
      awaits: WRITE_AWAITS,
      ownsError: true,
      // Still on screen while the refresh runs, its own reads are not asked again.
      gone: [taskKeys.one(task.id), taskKeys.dependencies(task.id)],
    },
    onSuccess: () => {
      forget('task', task.id)
      drafts.deleted(draftId(task.id))
      onDeleted?.()
    },
  })
  const message =
    descendants === null
      ? null
      : task.repeat
        ? `Delete “${task.title}”? It repeats ${lower(repeatName(task.repeat, today))}. Delete this one, or stop the series too?`
        : descendants < 0
          ? `Delete “${task.title}” and all its subtasks. This cannot be undone.`
          : descendants === 0
            ? `Delete “${task.title}”. This cannot be undone.`
            : `Delete “${task.title}” and its ${descendants} subtasks. This cannot be undone.`
  return { message, ask, remove }
}
