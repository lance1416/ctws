import type { TaskResponse } from '@ctws/contracts'
import { NotesInPlace } from '../../../shell/thing'
import { useTaskNotes } from './useTaskNotes'

/** The task's notes, written where they are read. */
export function TaskNotes({ task, onLeave }: { task: TaskResponse; onLeave: () => void }) {
  return (
    <NotesInPlace
      title={task.title}
      notes={useTaskNotes(task)}
      onLeave={onLeave}
      lineTasks={{ projectId: task.projectId }}
      className="border-t border-line pt-3"
    />
  )
}
