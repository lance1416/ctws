import { UNDERLINE } from '../../../../platform/ui/buttonStyles'
import type { TaskId, TaskStatus } from '@ctws/contracts'
import type { ReactNode } from 'react'
import { StatusMark } from '../../../../platform/ui/StatusMark'
import { ProjectSquare, useEveryProject } from '../../../../shell/projects'
import { ThingName } from '../../../../shell/inspector'

/** How a row here opens its task: over the page, or in a phone's sheet. */
export type OpensTask = {
  openId: TaskId | null
  open: (id: TaskId) => void
  rowRef: (id: TaskId) => (el: HTMLElement | null) => () => void
}

/** The rows of a block here: a rule between each. */
export const DAY_ROWS = 'divide-y divide-line'

/**
 * One task of the day: its status, its name opening it, and what the day did to it. The whole row
 * opens the task but for what else in it is pressed.
 */
export function DayRow({
  id,
  title,
  status,
  opens,
  under,
  trailing,
  acts = false,
  buttons = false,
  inset = false,
}: {
  id: TaskId
  title: string
  status: TaskStatus
  opens: OpensTask
  /** A second line under the name, on a phone. */
  under?: ReactNode
  /** At the row's end, where there is room for a line. */
  trailing?: ReactNode
  /** Its end is pressed: it is there on a phone too, on the second line, which the desk then has. */
  acts?: boolean
  /** What is pressed is buttons: on a phone a line of their own, from where the name starts. */
  buttons?: boolean
  /** Under its parent's line. */
  inset?: boolean
}) {
  return (
    <li
      data-day-task={id}
      className={`relative grid min-h-11 grid-cols-[16px_minmax(0,1fr)_auto] content-center items-center gap-x-2.5 py-1 pr-3.5 has-[[data-opens]:focus-visible]:outline-2 has-[[data-opens]:focus-visible]:-outline-offset-2 has-[[data-opens]:focus-visible]:outline-task ${inset ? 'pl-9' : 'pl-3.5'} ${acts ? 'max-lg:gap-y-1 max-lg:py-1.5' : ''} ${opens.openId === id ? 'bg-select' : 'hover:bg-hover'}`}
    >
      <span
        className={`col-start-1 row-start-1 flex ${under ? (acts ? 'row-end-3' : 'max-lg:row-end-3') : ''}`}
      >
        <StatusMark status={status} size={16} />
      </span>
      <button
        ref={opens.rowRef(id)}
        type="button"
        data-opens
        title={title}
        onClick={() => opens.open(id)}
        className="col-start-2 row-start-1 min-w-0 text-left text-ui outline-none after:absolute after:inset-0 max-lg:-col-end-1 max-lg:text-row"
      >
        <span
          data-row-title
          className={`lg:block lg:truncate max-lg:line-clamp-2 max-lg:wrap-anywhere ${
            status === 'cancelled' ? 'text-muted line-through' : 'text-ink'
          }`}
        >
          {title}
        </span>
      </button>
      {under && (
        <span
          className={`col-start-2 row-start-2 flex min-w-0 text-meta text-muted ${
            acts ? '' : 'lg:hidden'
          } ${acts && !buttons ? '' : 'max-lg:-col-end-1'}`}
        >
          {under}
        </span>
      )}
      {trailing && (
        <span
          className={`relative col-start-3 flex items-center ${
            acts ? 'row-start-2 lg:row-span-2 lg:row-start-1' : 'row-start-1 max-lg:hidden'
          } ${buttons ? 'max-lg:col-start-2 max-lg:row-start-3' : ''}`}
        >
          {trailing}
        </span>
      )}
    </li>
  )
}

/** A task's project: its square, and its name beside it where there is room for a line. */
export function ProjectOf({
  id,
  named = false,
  opens = false,
}: {
  id: string
  named?: boolean
  /** Its name opens it: not in a row that is one press. */
  opens?: boolean
}) {
  const project = useEveryProject().data?.find((p) => p.id === id)
  if (!project) return null
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ProjectSquare project={project} />
      {named &&
        (opens ? (
          <ThingName
            type="project"
            id={id}
            title={project.name}
            className={`truncate ${UNDERLINE}`}
          >
            {project.name}
          </ThingName>
        ) : (
          <span title={project.name} className="truncate">
            {project.name}
          </span>
        ))}
    </span>
  )
}
