import type { TaskResponse } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { MoreIcon, RemoveIcon, RepeatIcon, StopRepeatIcon } from '../../../platform/ui/icons'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { RemindItem } from '../../../shell/reminders'

/** The inspector's "…" on a task: a reminder, its repeat, then deleting it. */
export function TaskMore({
  task,
  onEditRepeat,
  onStopRepeat,
  onDelete,
}: {
  task: TaskResponse
  onEditRepeat: () => void
  onStopRepeat: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger aria-label="More" title="More" className={`${ICON_BUTTON} shrink-0`}>
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={MENU_SURFACE}>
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
          <DropdownMenu.Item
            onSelect={onDelete}
            className={MENU_ITEM.replace('text-ink', 'text-stop-t')}
          >
            <RemoveIcon size={14} aria-hidden="true" />
            Delete…
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
