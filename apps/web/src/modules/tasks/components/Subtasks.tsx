import type { ChildCounts, TaskId, TaskResponse } from '@ctws/contracts'
import { useState } from 'react'
import { TreeIcon } from '../../../platform/ui/icons'
import { isFinished, type StatusMove, toggleDoneTarget } from '../logic/status'
import { OtherTask } from './Dependencies'
import { Field, FIELD_ADD } from './InspectorField'
import { ProgressSquare } from './ProgressSquare'
import { StatusButton } from './StatusControls'

/** More than these and "All N" opens the rest in their place. */
const SHOWN = 5

/** What a task is made of: how far it is, each part with its status and its name, and one more. */
export function Subtasks({
  counts,
  subtasks,
  onStatus,
  onAdd,
}: {
  counts: ChildCounts | undefined
  subtasks: readonly { task: TaskResponse; counts: ChildCounts | undefined }[]
  onStatus: (id: TaskId, status: StatusMove) => void
  /** Null where nothing fits under it. */
  onAdd: (() => void) | null
}) {
  const [whole, setWhole] = useState(false)
  if (!onAdd && subtasks.length === 0) return null
  return (
    <Field icon={<TreeIcon size={16} aria-hidden="true" />} name="Subtasks" top>
      <div className="flex min-w-0 flex-1 flex-col">
        {counts && counts.counted > 0 && (
          <p className="flex min-h-8 items-center text-ui text-ink tabular-nums max-lg:min-h-11">
            {counts.done} of {counts.counted} done
          </p>
        )}
        {subtasks.length > 0 && (
          <ul data-subtasks className="flex flex-col">
            {subtasks.slice(0, whole ? undefined : SHOWN).map(({ task, counts: under }) => (
              <OtherTask
                key={task.id}
                item={{ ...task, projectName: '', done: isFinished(task.status) }}
                here={task.projectId}
                mark={
                  // Its sign is in line with the words above it.
                  <span className="-ml-1.5 flex shrink-0">
                    {under ? (
                      // Its own subtasks' to change.
                      <span className="flex size-7 shrink-0 items-center justify-center">
                        <ProgressSquare status={task.status} children={under} />
                      </span>
                    ) : (
                      <StatusButton
                        status={task.status}
                        title={task.title}
                        size={16}
                        inTabs
                        onClick={() => onStatus(task.id, toggleDoneTarget(task.status))}
                      />
                    )}
                  </span>
                }
              />
            ))}
          </ul>
        )}
        {subtasks.length > SHOWN && (
          <button type="button" onClick={() => setWhole(!whole)} className={FIELD_ADD}>
            {whole ? 'Show fewer' : `All ${subtasks.length}`}
          </button>
        )}
        {onAdd && (
          <button type="button" onClick={onAdd} className={FIELD_ADD}>
            Add a subtask
          </button>
        )}
      </div>
    </Field>
  )
}
