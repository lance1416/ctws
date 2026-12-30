import type { TaskStatus } from '@ctws/contracts'
import {
  DeleteIcon,
  GoOnIcon,
  MarkDoneIcon,
  MoveToIcon,
  NewIcon,
  RemindIcon,
} from '../../../platform/ui/icons'
import type { Action } from '../../../shell/actions'
import { statusActions } from './keys'
import { isFinished, type StatusMove } from './status'

/** Search's actions on a task's status: what X and S do to it as it stands. */
export function statusToDo(status: TaskStatus, set: (next: StatusMove) => void): Action[] {
  const { start, complete } = statusActions(status, set)
  return [
    {
      id: 'task.complete',
      label: isFinished(status) ? 'Reopen' : 'Mark done',
      icon: MarkDoneIcon,
      keys: 'X',
      run: complete,
    },
    {
      id: 'task.start',
      label: status === 'in_progress' ? 'Pause' : 'Start',
      icon: GoOnIcon,
      keys: 'S',
      run: start,
    },
  ]
}

export const remindOf = (run: () => void): Action => ({
  id: 'remind',
  label: 'Remind me…',
  icon: RemindIcon,
  keys: 'R',
  run,
})

export const moveOf = (run: () => void, keys?: string): Action => ({
  id: 'task.move',
  label: 'Move to…',
  icon: MoveToIcon,
  ...(keys && { keys }),
  run,
})

export const deleteOf = (run: () => void): Action => ({
  id: 'task.delete',
  label: 'Delete…',
  icon: DeleteIcon,
  stop: true,
  run,
})

export const addChildOf = (run: () => void, keys?: string): Action => ({
  id: 'task.addChild',
  label: 'Add a subtask',
  icon: NewIcon,
  ...(keys && { keys }),
  run,
})
