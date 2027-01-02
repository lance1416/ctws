import type { TaskResponse, TaskStatus } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef, useState } from 'react'
import type { HeldMenu } from '../../../platform/ui/ActionMenu'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  CollapseIcon,
  FlagIcon,
  MoreIcon,
  NewIcon,
  OpenFullIcon,
  DeleteIcon,
  MoveToIcon,
} from '../../../platform/ui/icons'
import { MenuContent, SubMenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { giveBack } from '../../../platform/ui/opener'
import { usePhone } from '../../../platform/ui/phone'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { RemindItem } from '../../../shell/reminders'
import { StatusItems } from './StatusPicker'
import { type Assign, PersonOfMenu, usePersonActs } from './TaskPerson'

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
  assign,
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
} & Assign) {
  const phone = usePhone()
  const trigger = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const personActs = usePersonActs({ task, assign }, () => setChoosing(true))
  const menu = (
    <DropdownMenu.Root
      modal={false}
      {...(held && { open: held.open, onOpenChange: held.onOpenChange })}
    >
      <DropdownMenu.Trigger
        ref={trigger}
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
                <SubMenuContent className={MENU_SURFACE} onClick={(e) => e.stopPropagation()}>
                  <StatusItems status={task.status} onPick={onStatus} />
                </SubMenuContent>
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
            <MoveToIcon size={14} aria-hidden="true" className="text-muted" />
            Move to…
          </DropdownMenu.Item>
          {personActs.map(({ label, icon: Icon, run }) => (
            <DropdownMenu.Item key={label} onSelect={run} className={MENU_ITEM}>
              <Icon size={14} aria-hidden="true" className="text-muted" />
              {label}
            </DropdownMenu.Item>
          ))}
          {onDelete && (
            <DropdownMenu.Item
              onSelect={onDelete}
              className={MENU_ITEM.replace('text-ink', 'text-stop-t')}
            >
              <DeleteIcon size={14} aria-hidden="true" />
              Delete…
            </DropdownMenu.Item>
          )}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
  if (personActs.length === 0) return menu
  return (
    <span
      className="relative flex shrink-0"
      // A press in the list, drawn elsewhere, is not the row's: it neither opens nor drags it.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {menu}
      {choosing && (
        <PersonOfMenu
          task={task}
          onClose={() => {
            setChoosing(false)
            setTimeout(() => giveBack(trigger.current))
          }}
        />
      )}
    </span>
  )
}
