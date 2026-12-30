import type { TaskId, TaskResponse } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { type Goes, goesWith, goesWords } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { useForgetRecent } from '../../../shell/search'
import { deleteTask, projectTasksQuery, taskKeys } from '../api'
import { repeatName } from '../logic/repeat'
import { WRITE_AWAITS } from '../api'
import { forgetTask } from './taskDrafts'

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
  const [goes, setGoes] = useState<Goes | null>(null)
  const doomed = useRef<TaskId[]>([])
  const ask = async () => {
    setDescendants(null)
    setGoes(await goesWith(qc, { type: 'task', id: task.id }))
    try {
      const all = await qc.fetchQuery({ ...projectTasksQuery(task.projectId), staleTime: 0 })
      const below: TaskId[] = []
      let frontier = [task.id]
      while (frontier.length > 0) {
        const kids = all.tasks.filter((t) => t.parentId !== null && frontier.includes(t.parentId))
        frontier = kids.map((t) => t.id)
        below.push(...frontier)
      }
      doomed.current = below
      setDescendants(below.length)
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
      // What was written in them and not saved goes with them, unsaid: they were deleted here.
      for (const id of [task.id, ...doomed.current]) forgetTask(drafts, id)
      onDeleted?.()
    },
  })
  return { message: goes && descendants !== null ? question() : null, ask, remove }

  function question() {
    const under = descendants!
    const taken = goesWords(goes!, under > 0 ? { on: 'it and its subtasks' } : {})
    const subtasks = under === 1 ? 'its subtask' : `its ${under} subtasks`
    if (!task.repeat) {
      const what = under < 0 ? ' and all its subtasks' : under === 0 ? '' : ` and ${subtasks}`
      return `Delete “${task.title}”${what}?${taken} This cannot be undone.`
    }
    const also =
      under === 0 ? '' : under === 1 ? ' Its subtask goes too.' : ` Its ${under} subtasks go too.`
    // The next one is made with a copy of what is linked and saved on this one, not its reminder.
    const kept =
      task.nextId === null && goes !== 'uncounted' && goes!.savedLinks + goes!.connections > 0
        ? ' With “Delete this one”, the next one keeps a copy of its web links and connections.'
        : ''
    return `Delete “${task.title}”? It repeats ${lower(repeatName(task.repeat, today))}.${under < 0 ? ' Its subtasks go too.' : also}${taken}${kept} Delete this one, or stop the series too? This cannot be undone.`
  }
}
