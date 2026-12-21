import type { TaskResponse } from '@ctws/contracts'
import { useRef, useState, type ReactNode } from 'react'
import { problemText } from '../../../platform/http/api'
import { ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import { DetailPane } from '../../../platform/ui/DetailPane'
import { useTimeZone } from '../../../shell/auth'
import { useInspectedOf } from '../../../shell/layout'
import { useRecordRecent } from '../../../shell/search'
import { revealHref } from '../logic/crumb'
import { TaskPanel } from './TaskPanel'
import { useDeleteTask } from './useDeleteTask'

type Props = {
  task: TaskResponse
  onClose: () => void
  /** Opened from a list in the inspector: that list's action, under the facts. */
  act?: ReactNode
  /**
   * Deleted: where it was shown goes too. The inspector's, which nothing else closes; a page's pane
   * is closed by its list, whose row has gone.
   */
  onDeleted?: () => void
}

/** One task in the pane, which floats over the list it was opened from. */
export function TaskDetail({ task, onClose }: Props) {
  // The pane is the inspector a task's own list opens it in: `L` links from it.
  useInspectedOf({ type: 'task', id: task.id, title: task.title })
  return (
    <DetailPane label="Task details" onClose={onClose} over>
      <TaskDetailBody task={task} onClose={onClose} />
    </DetailPane>
  )
}

/** The task itself, wherever it is shown: the pane above, and the inspector. */
export function TaskDetailBody({ task, onClose, act, onDeleted }: Props) {
  useRecordRecent({
    type: 'task',
    id: task.id,
    title: task.title,
    to: revealHref(task.projectId, task.id),
    kind: 'Task',
  })
  /** The pane's body: where focus goes back to, rather than <body>. */
  const panel = useRef<HTMLDivElement>(null)
  const today = ymd(useNow(), useTimeZone())
  const doomed = useDeleteTask(task, today, onDeleted)
  const [deleting, setDeleting] = useState(false)

  return (
    <div ref={panel} tabIndex={-1} className="flex flex-1 flex-col focus:outline-none">
      <TaskPanel
        task={task}
        act={act}
        onDelete={() => {
          doomed.ask()
          setDeleting(true)
        }}
        onLeaveNotes={() => panel.current?.focus()}
        onClose={onClose}
      />
      {deleting && (
        <DeleteConfirm
          label="Confirm deleting this task"
          message={doomed.message ?? 'Delete task…'}
          busy={doomed.message === null || doomed.remove.isPending}
          onCancel={() => setDeleting(false)}
          onConfirm={() => {
            setDeleting(false)
            doomed.remove.mutate(task.repeat ? 'keep' : 'stop')
          }}
          {...(task.repeat && {
            confirm: 'Delete this one',
            also: {
              label: 'Delete and stop',
              onConfirm: () => {
                setDeleting(false)
                doomed.remove.mutate('stop')
              },
            },
          })}
        />
      )}
      {doomed.remove.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(doomed.remove.error) ?? "Couldn't delete it"}
        </p>
      )}
    </div>
  )
}
