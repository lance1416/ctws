import type { ProjectResponse } from '@ctws/contracts'
import { InboxIcon } from '../../platform/ui/icons'
import { squareClass } from './projectColor'

const SIZES = {
  20: { box: 'size-5 rounded-small text-initials', icon: 12 },
  28: { box: 'size-7 rounded-control text-initials', icon: 16 },
  34: { box: 'size-8.5 rounded-control text-ui font-medium', icon: 18 },
  56: { box: 'size-14 rounded-container text-subject', icon: 24 },
} as const

/**
 * A project's square: its colour, solid, with its initials in white; at least 20px. The
 * inbox is a grey square with the inbox icon instead. Always beside the project's name, or named
 * by `title` where the name is not in the row.
 */
export function ProjectSquare({
  project,
  size = 20,
  className = '',
}: {
  project: Pick<ProjectResponse, 'name' | 'color' | 'initials' | 'isInbox'>
  size?: 20 | 28 | 34 | 56
  className?: string
}) {
  const { box, icon } = SIZES[size]
  if (project.isInbox)
    return (
      <span
        aria-hidden="true"
        className={`inline-grid shrink-0 place-items-center bg-project-bg text-project ${box} ${className}`}
      >
        <InboxIcon size={icon} />
      </span>
    )
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center text-on-project ${squareClass(project.color)} ${box} ${className}`}
    >
      {project.initials}
    </span>
  )
}
