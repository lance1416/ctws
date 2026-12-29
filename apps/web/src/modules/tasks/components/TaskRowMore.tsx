import type { TaskResponse } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { KIND_ICON, MoreIcon, NewIcon, OpenFullIcon } from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { RemindItem } from '../../../shell/reminders'

const ProjectIcon = KIND_ICON.project

/** A row's "…": what its hover controls and keys do, for a press. */
export function TaskRowMore({
  task,
  onOpen,
  onAddChild,
  onMove,
}: {
  task: TaskResponse
  onOpen: () => void
  onAddChild?: (() => void) | undefined
  onMove: () => void
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        aria-label={`More for “${task.title}”`}
        title="More"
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
        >
          <DropdownMenu.Item onSelect={onOpen} className={MENU_ITEM}>
            <OpenFullIcon size={14} aria-hidden="true" className="text-muted" />
            Open
          </DropdownMenu.Item>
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
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
