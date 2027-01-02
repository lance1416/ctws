import type { DeletedKind, Deletion } from '@ctws/contracts'
import { initialsOf } from '@ctws/core'
import { Avatar } from '../../platform/ui/Avatar'
import {
  KIND_ICON,
  messageIcon,
  NoteFolderIcon,
  TeamIcon,
  ToDoIcon,
  WebAddressIcon,
  type IconComponent,
} from '../../platform/ui/icons'
import { ProjectSquare } from '../projects/ProjectSquare'
import { TeamMark } from '../teams/TeamMark'
import { KIND_TEXT, KIND_TINT } from '../../platform/ui/kinds'

/** A deleted thing's kind, as its filter and its row show it. */
export const deletedIcon = (type: DeletedKind): IconComponent =>
  type === 'folder'
    ? NoteFolderIcon
    : type === 'resource'
      ? WebAddressIcon
      : type === 'team'
        ? TeamIcon
        : KIND_ICON[type]

/** What a row starts with: a person's initials, a project's square, a team's mark, a task's open circle, else its kind's badge. */
export function DeletedMark({ deletion: d }: { deletion: Deletion }) {
  if (d.type === 'person') return <Avatar initials={initialsOf(d.title)} size={24} />
  if (d.square)
    return (
      <span className="inline-grid size-6 shrink-0 place-items-center">
        <ProjectSquare project={{ ...d.square, name: d.title, isInbox: false }} />
      </span>
    )
  if (d.type === 'team' && d.color) return <TeamMark color={d.color} size={24} />
  if (d.type === 'task')
    return (
      <span aria-hidden="true" className="inline-grid size-6 shrink-0 place-items-center">
        <ToDoIcon size={16} className="text-muted" />
      </span>
    )
  const kind =
    d.type === 'folder' ? 'note' : d.type === 'resource' || d.type === 'team' ? 'project' : d.type
  const Icon = d.message ? messageIcon(d.message.channel, d.message.direction) : deletedIcon(d.type)
  return (
    <span
      aria-hidden="true"
      className={`inline-grid size-6 shrink-0 place-items-center rounded-control ${KIND_TINT[kind]} ${KIND_TEXT[kind]}`}
    >
      <Icon size={14} />
    </span>
  )
}
