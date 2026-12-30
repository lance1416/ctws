import type { TaskResponse } from '@ctws/contracts'
import { useRef, useState, type ReactNode } from 'react'
import { problemText } from '../../../platform/http/api'
import { ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { DetailPane } from '../../../platform/ui/DetailPane'
import { KIND_ICON } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { PanelKind, type Steps } from '../../../platform/ui/PanelHead'
import { useTimeZone } from '../../../shell/auth'
import { useIsInspecting } from '../../../shell/inspector'
import { useInspectedOf } from '../../../shell/layout'
import { useRecordRecent } from '../../../shell/search'
import { revealHref } from '../logic/crumb'
import { DeleteTaskQuestion } from './DeleteTaskQuestion'
import { TaskPanel } from './TaskPanel'
import { leaveTask } from './tree/useTreeParams'
import { useDeleteTask } from './useDeleteTask'

type Props = {
  task: TaskResponse
  /** Opened from a list in the inspector: that list's action, under the facts. */
  act?: ReactNode
  /**
   * Deleted: where it was shown goes too. The inspector's, which nothing else closes; a page's pane
   * is closed by its list, whose row has gone.
   */
  onDeleted?: () => void
}

/**
 * One task in the pane, which floats over the list it was opened from. What is opened from inside it
 * shows in its place, in the inspector, with the way back.
 */
export function TaskDetail({
  task,
  steps,
  onClose,
}: {
  task: TaskResponse
  /** Along the list it was opened from. */
  steps: Steps | null
  onClose: () => void
}) {
  // The pane is the inspector a task's own list opens it in: `L` links from it.
  const isInspecting = useIsInspecting()
  useInspectedOf(isInspecting ? null : { type: 'task', id: task.id, title: task.title })
  return (
    <DetailPane
      label="Task details"
      onClose={onClose}
      under={{ title: task.title, thing: `task:${task.id}`, leave: leaveTask }}
      head={{
        of: task.id,
        kind: (
          <PanelKind icon={KIND_ICON.task} tone={KIND_TEXT.task}>
            Task
          </PanelKind>
        ),
        steps,
      }}
    >
      <TaskDetailBody task={task} />
    </DetailPane>
  )
}

/** The task itself, wherever it is shown: the pane above, and the inspector. */
export function TaskDetailBody({ task, act, onDeleted }: Props) {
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
      />
      {deleting && (
        <DeleteTaskQuestion
          task={task}
          message={doomed.message}
          busy={doomed.remove.isPending}
          onCancel={() => setDeleting(false)}
          onAnswer={(series) => {
            setDeleting(false)
            doomed.remove.mutate(series)
          }}
        />
      )}
      {doomed.remove.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(doomed.remove.error) ?? 'Couldn’t delete it'}
        </p>
      )}
    </div>
  )
}
