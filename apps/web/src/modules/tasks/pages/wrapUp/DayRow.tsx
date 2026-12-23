import type { TaskId, TaskStatus } from '@ctws/contracts'
import type { ReactNode } from 'react'
import { StatusMark } from '../../../../platform/ui/StatusMark'
import { ProjectSquare, useEveryProject } from '../../../../shell/projects'

/** How a row here opens its task: over the page, or in a phone's sheet. */
export type OpensTask = {
  openId: TaskId | null
  open: (id: TaskId) => void
  rowRef: (id: TaskId) => (el: HTMLElement | null) => () => void
}

/** The rows of a block here: a rule between each. */
export const DAY_ROWS = 'divide-y divide-line'

/** One task of the day: its status, its name opening it, and what the day did to it. */
export function DayRow({
  id,
  title,
  status,
  opens,
  under,
  trailing,
  inset = false,
  struck = status === 'cancelled',
}: {
  id: TaskId
  title: string
  status: TaskStatus
  opens: OpensTask
  /** On a phone, a second line under the name. */
  under?: ReactNode
  trailing?: ReactNode
  /** Under its parent's line. */
  inset?: boolean
  struck?: boolean
}) {
  return (
    <li
      data-day-task={id}
      className={`flex min-h-11 items-center gap-2.5 pr-3.5 ${inset ? 'pl-9' : 'pl-3.5'} ${
        opens.openId === id ? 'bg-select' : 'hover:bg-hover'
      }`}
    >
      <StatusMark status={status} size={16} />
      <button
        ref={opens.rowRef(id)}
        type="button"
        onClick={() => opens.open(id)}
        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center py-1 text-left"
      >
        <span
          className={`max-w-full truncate text-ui max-lg:text-row ${
            struck ? 'text-muted line-through' : 'text-ink'
          }`}
        >
          {title}
        </span>
        {under && <span className="text-meta text-muted lg:hidden">{under}</span>}
      </button>
      {trailing}
    </li>
  )
}

/** A task's project, by its square, and its name beside it where there is room for a line. */
export function ProjectOf({ id, name }: { id: string; name?: string }) {
  const project = useEveryProject().data?.find((p) => p.id === id)
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {project && <ProjectSquare project={project} />}
      {name !== undefined && <span className="truncate">{name}</span>}
    </span>
  )
}
