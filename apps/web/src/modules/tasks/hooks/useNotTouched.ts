import type { TaskId, TaskResponse } from '@ctws/contracts'
import { useRef, useState } from 'react'
import { useTaskActions } from './useTaskActions'

/**
 * What a day had planned and not touched, with another day given here shown at once. Today's row
 * leaves as it is planned on, and is back where it stood when that is undone, though the change
 * log now has it touched; a day gone by keeps its rows.
 */
export function useNotTouched({
  day,
  isToday,
  tasks,
}: {
  day: string
  isToday: boolean
  tasks: readonly TaskResponse[]
}) {
  // Planned here, until the list has been read again with it.
  const [moved, setMoved] = useState<ReadonlyMap<TaskId, string | null>>(new Map())
  // Undone here: drawn though the list has let it go.
  const [back, setBack] = useState<ReadonlySet<TaskId>>(new Set())
  const planned = useRef(new Map<TaskId, { task: TaskResponse; at: number }>())
  const forget = (id: TaskId) =>
    setMoved((was) => {
      const next = new Map(was)
      next.delete(id)
      return next
    })
  const drawBack = (id: TaskId, on: boolean) =>
    setBack((was) => {
      const next = new Set(was)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const actions = useTaskActions({
    onShown: (id, { scheduledOn }) => {
      if (scheduledOn === undefined) return
      setMoved((was) => new Map(was).set(id, scheduledOn))
      drawBack(id, scheduledOn === day)
    },
    onFailed: (id, { scheduledOn }) => {
      forget(id)
      // The undo was not saved: it is planned for the other day still.
      if (scheduledOn === day) drawBack(id, false)
    },
    onSettled: forget,
  })
  const listed = [...tasks]
  if (isToday)
    for (const [id, { task, at }] of [...planned.current].sort((a, b) => a[1].at - b[1].at))
      if (back.has(id) && !tasks.some((t) => t.id === id)) listed.splice(at, 0, task)
  const rows = listed
    .map((t) => ({ ...t, scheduledOn: moved.has(t.id) ? moved.get(t.id)! : t.scheduledOn }))
    .filter((t) => !isToday || !moved.has(t.id) || t.scheduledOn === day)
  return {
    rows,
    planFor: (id: TaskId, to: string, after: () => void) => {
      const at = listed.findIndex((t) => t.id === id)
      if (at >= 0) planned.current.set(id, { task: listed[at]!, at })
      actions.patch(id, { scheduledOn: to }, after)
    },
  }
}
