import type { TaskResponse } from '@ctws/contracts'
import { EditIcon, InfoIcon, RepeatIcon } from '../../../platform/ui/icons'
import { repeatBase, repeatName } from '../logic/repeat'
import { Field } from './InspectorField'
import { RepeatEditor } from './RepeatEditor'

const NO_DATE = 'Set a plan or due date first. The rule counts from it.'
const PARENT = 'Tasks with subtasks can’t repeat. Their status comes from the subtasks.'

/**
 * How the task repeats, changed where it is read. A task that cannot repeat keeps the control,
 * greyed, with the reason under it, so the option is seen to exist.
 */
export function RepeatField({
  task,
  parent,
  today,
  timeZone,
  editing,
  onEditing,
}: {
  task: TaskResponse
  /** It has subtasks, whose status is its own. */
  parent: boolean
  today: string
  timeZone: string
  /** The editor is open: from here, or from the inspector's More. */
  editing: boolean
  onEditing: (open: boolean) => void
}) {
  const base = repeatBase(task, timeZone)
  const why = parent ? PARENT : base === null ? NO_DATE : null
  const said = task.repeat ? repeatName(task.repeat, today) : 'Does not repeat'
  return (
    <Field icon={<RepeatIcon size={16} aria-hidden="true" />} name="Repeat" top={why !== null}>
      {why !== null ? (
        <div className="flex min-w-0 flex-col gap-1 py-1">
          <button
            type="button"
            aria-disabled="true"
            aria-describedby={`why-repeat-${task.id}`}
            title={why}
            className="h-7 self-start rounded-control border border-dashed border-line-strong px-2 text-ui text-muted opacity-70 max-lg:tap"
          >
            Does not repeat
          </button>
          <p id={`why-repeat-${task.id}`} className="flex gap-1.5 text-meta text-muted">
            <InfoIcon size={12} aria-hidden="true" className="mt-[0.2em] shrink-0" />
            {why}
          </p>
        </div>
      ) : (
        <button
          type="button"
          aria-label={`Repeat: ${said}`}
          aria-haspopup="dialog"
          onClick={() => onEditing(true)}
          className="-mx-1.5 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control px-1.5 text-ui text-ink hover:bg-hover max-lg:tap"
        >
          <span className={`truncate ${task.repeat ? '' : 'text-muted'}`}>{said}</span>
          <EditIcon size={14} aria-hidden="true" className="ml-auto shrink-0 text-muted" />
        </button>
      )}
      {editing && base && (
        <RepeatEditor task={task} base={base} today={today} onClose={() => onEditing(false)} />
      )}
    </Field>
  )
}
