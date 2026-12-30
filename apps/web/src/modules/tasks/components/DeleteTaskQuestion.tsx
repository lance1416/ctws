import type { TaskResponse } from '@ctws/contracts'
import { useEffect, useEffectEvent } from 'react'
import { refusalText } from '../../../platform/http/retry'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import { useUndo } from '../../../platform/ui/undo'
import { useAccountToday } from '../../../shell/auth'
import { useDeleteTask } from './useDeleteTask'

/** What deleting a task asks; one that repeats can be deleted alone, or its series stopped too. */
export function DeleteTaskQuestion({
  task,
  message,
  busy = false,
  onAnswer,
  onCancel,
}: {
  task: TaskResponse
  /** Null while what goes with it is counted. */
  message: string | null
  busy?: boolean
  onAnswer: (series: 'keep' | 'stop') => void
  onCancel: () => void
}) {
  return (
    <DeleteConfirm
      label="Confirm deleting this task"
      message={message ?? 'Delete task…'}
      busy={busy || message === null}
      onCancel={onCancel}
      onConfirm={() => onAnswer(task.repeat ? 'keep' : 'stop')}
      {...(task.repeat && {
        confirm: 'Delete this one',
        also: { label: 'Delete and stop', onConfirm: () => onAnswer('stop') },
      })}
    />
  )
}

/** The question asked from a row: the foot says when the task could not go. */
export function DeleteFromRow({
  task,
  onClose,
  onDeleted,
}: {
  task: TaskResponse
  onClose: () => void
  onDeleted?: () => void
}) {
  const say = useUndo()
  const doomed = useDeleteTask(task, useAccountToday(), onDeleted)
  const ask = useEffectEvent(() => void doomed.ask())
  useEffect(() => ask(), [])
  const remove = (series: 'keep' | 'stop') =>
    void doomed.remove
      .mutateAsync(series)
      .catch((e: unknown) =>
        say.failed(() => remove(series), refusalText(e), `Couldn’t delete “${task.title}”.`),
      )
  return (
    <DeleteTaskQuestion
      task={task}
      message={doomed.message}
      onCancel={onClose}
      onAnswer={(series) => {
        onClose()
        remove(series)
      }}
    />
  )
}
