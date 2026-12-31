import type { TaskId, TaskResponse } from '@ctws/contracts'
import { nextRepeatDay } from '@ctws/core'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTimeZone } from '../../../shell/auth'
import { useSayDeleted } from '../../../shell/deletions'
import { type Goes, goesWith } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { useForgetRecent } from '../../../shell/search'
import { deleteTask, projectTasksQuery, taskKeys } from '../api'
import { deleteQuestion } from '../logic/deleteQuestion'
import { repeatBase, repeatName } from '../logic/repeat'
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
  const zone = useTimeZone()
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
  const sayDeleted = useSayDeleted()
  const remove = useMutation({
    mutationFn: (series: 'keep' | 'stop' = 'stop') => deleteTask(task.id, series),
    meta: {
      changes: ['task'],
      awaits: WRITE_AWAITS,
      ownsError: true,
      // Still on screen while the refresh runs, its own reads are not asked again.
      gone: [taskKeys.one(task.id), taskKeys.dependencies(task.id)],
    },
    onSuccess: (answer) => {
      forget('task', task.id)
      // What was written in them and not saved goes with them, unsaid: they were deleted here.
      for (const id of [task.id, ...doomed.current]) forgetTask(drafts, id)
      sayDeleted({ id: task.id, name: task.title, answers: [answer] })
      onDeleted?.()
    },
  })
  const series = () => {
    if (!task.repeat) return null
    const anchor = repeatBase(task, zone)?.day
    // As the server makes it: none where one was made already, or the rule has run out.
    const nextFollows =
      task.nextId === null &&
      anchor !== undefined &&
      nextRepeatDay(task.repeat, { anchor, today, doneOn: today }) !== null
    return { said: lower(repeatName(task.repeat, today)), nextFollows }
  }
  const message =
    goes && descendants !== null ? deleteQuestion(task.title, goes, descendants, series()) : null
  return { message, ask, remove }
}
