import type { TaskResponse, TaskStatus } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { HeldMenu } from '../../../platform/ui/ActionMenu'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  CollapseIcon,
  FlagIcon,
  KIND_ICON,
  MoreIcon,
  NewIcon,
  OpenFullIcon,
  RemoveIcon,
} from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { usePhone } from '../../../platform/ui/phone'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { RemindItem } from '../../../shell/reminders'
import { StatusItems } from './StatusPicker'

const ProjectIcon = KIND_ICON.project

/** A row's "…": what its hover controls and keys do, for a press. */
export function TaskRowMore({
  task,
  onOpen,
  onAddChild,
  onMove,
  onStatus,
  onDue,
  onDelete,
  held,
}: {
  task: TaskResponse
  onOpen: () => void
  onAddChild?: (() => void) | undefined
  onMove: () => void
  /** What the row itself has no place for: its status, the day it is due, deleting it. */
  onStatus?: ((to: TaskStatus) => void) | undefined
  onDue?: (() => void) | undefined
  onDelete?: (() => void) | undefined
  /** Opened by a press held on the row or a right click too. */
  held?: HeldMenu | undefined
}) {
  const phone = usePhone()
  return (
    <DropdownMenu.Root
      modal={false}
      {...(held && { open: held.open, onOpenChange: held.onOpenChange })}
    >
      <DropdownMenu.Trigger
        aria-label={`More for “${task.title}”`}
        title="More"
        // Its row's "." opens it: the rows of a list are one tab stop.
        {...(!phone && { tabIndex: -1 })}
        className={`${ICON_BUTTON} shrink-0 max-lg:size-11`}
      >
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {/* Drawn elsewhere, its clicks still reach the row it belongs to, which would open. */}
        <MenuContent
          align="end"
          sideOffset={4}
          className={MENU_SURFACE}
          onClick={(e) => e.stopPropagation()}
          {...(held?.onClosed && { onCloseAutoFocus: held.onClosed })}
        >
          <DropdownMenu.Item onSelect={onOpen} className={MENU_ITEM}>
            <OpenFullIcon size={14} aria-hidden="true" className="text-muted" />
            Open
          </DropdownMenu.Item>
          {onStatus && (
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className={`${MENU_ITEM} data-[state=open]:bg-hover`}>
                <span aria-hidden="true" className="flex">
                  <StatusMark status={task.status} />
                </span>
                Status
                <CollapseIcon size={12} aria-hidden="true" className="ml-auto text-muted" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent
                  sideOffset={4}
                  className={MENU_SURFACE}
                  onClick={(e) => e.stopPropagation()}
                >
                  <StatusItems status={task.status} onPick={onStatus} />
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          )}
          {onDue && (
            <DropdownMenu.Item onSelect={onDue} className={MENU_ITEM}>
              <FlagIcon size={14} aria-hidden="true" className="text-muted" />
              Due…
            </DropdownMenu.Item>
          )}
          <RemindItem thing={{ type: 'task', id: task.id, title: task.title }} />
          {onAddChild && !task.repeat && (
            <DropdownMenu.Item onSelect={onAddChild} className={MENU_ITEM}>
              <NewIcon size={14} aria-hidden="true" className="text-muted" />
              Add a subtask
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item onSelect={onMove} className={MENU_ITEM}>
            <ProjectIcon size={14} aria-hidden="true" className="text-muted" />
            Move to…
          </DropdownMenu.Item>
          {onDelete && (
            <DropdownMenu.Item
              onSelect={onDelete}
              className={MENU_ITEM.replace('text-ink', 'text-stop-t')}
            >
              <RemoveIcon size={14} aria-hidden="true" />
              Delete…
            </DropdownMenu.Item>
          )}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
