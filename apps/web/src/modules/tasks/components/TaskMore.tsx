import type { TaskResponse } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  KIND_ICON,
  LockIcon,
  MoreIcon,
  RemoveIcon,
  RepeatIcon,
  StopRepeatIcon,
} from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { RemindItem } from '../../../shell/reminders'

const ProjectIcon = KIND_ICON.project

/** The inspector's "…" on a task: a reminder, its repeat, what it waits
 * on, where it is, then deleting it. */
export function TaskMore({
  task,
  onEditRepeat,
  onStopRepeat,
  onWaitOn,
  onMove,
  onDelete,
}: {
  task: TaskResponse
  onEditRepeat: () => void
  onStopRepeat: () => void
  /** Names a task it waits on; nothing for one that has them listed, with their own Add. */
  onWaitOn?: (() => void) | undefined
  onMove: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger aria-label="More" title="More" className={`${ICON_BUTTON} shrink-0`}>
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
          <RemindItem thing={{ type: 'task', id: task.id, title: task.title }} />
          {task.repeat && (
            <>
              <DropdownMenu.Item onSelect={onEditRepeat} className={MENU_ITEM}>
                <RepeatIcon size={14} aria-hidden="true" className="text-muted" />
                Edit repeat
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={onStopRepeat} className={MENU_ITEM}>
                <StopRepeatIcon size={14} aria-hidden="true" className="text-muted" />
                Stop repeating
              </DropdownMenu.Item>
            </>
          )}
          {onWaitOn && (
            <DropdownMenu.Item onSelect={onWaitOn} className={MENU_ITEM}>
              <LockIcon size={14} aria-hidden="true" className="text-muted" />
              Waiting on…
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item onSelect={onMove} className={MENU_ITEM}>
            <ProjectIcon size={14} aria-hidden="true" className="text-muted" />
            Move to…
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={onDelete}
            className={MENU_ITEM.replace('text-ink', 'text-stop-t')}
          >
            <RemoveIcon size={14} aria-hidden="true" />
            Delete…
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
