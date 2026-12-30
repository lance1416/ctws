import { TASK_STATUSES, type TaskStatus } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { EditIcon, ExpandIcon } from '../../../platform/ui/icons'
import { MenuTick } from '../../../platform/ui/MenuTick'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { STATUS_LABEL, StatusMark } from '../../../platform/ui/StatusMark'

/** In a row: what is moving in green, what is shelved in an outline, the rest plain. */
const ROW_LOOK: Record<TaskStatus, string> = {
  todo: 'bg-hover text-muted',
  in_progress: 'bg-go-bg font-medium text-go-t',
  backlog: 'border border-line-strong text-muted',
  done: 'bg-hover text-muted',
  cancelled: 'bg-hover text-muted line-through',
}

/**
 * The status, changed where it is shown, in the pane and in a row of the tree: the same menu. A pick
 * writes at once.
 */
export function StatusPicker({
  status,
  onPick,
  of,
  look = 'field',
}: {
  status: TaskStatus
  onPick: (next: TaskStatus) => void
  /** Whose it is, in a list of them: the name says so. */
  of?: string
  look?: 'field' | 'row'
}) {
  const row = look === 'row'
  return (
    // Not modal: the page behind keeps its scroll bar, so nothing on it moves.
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        // The name carries the current value: this one button both shows and changes it.
        aria-label={`Status${of ? ` of “${of}”` : ''}: ${STATUS_LABEL[status]}`}
        // A row is one tab stop; its keys change the status too.
        {...(row ? { tabIndex: -1, title: 'Change status' } : {})}
        onPointerDown={(e) => {
          // Shift with a press is the row's, which it picks.
          if (row && e.shiftKey) e.preventDefault()
        }}
        className={
          row
            ? `inline-flex h-5 items-center gap-1 rounded-control pr-1 pl-2 text-meta whitespace-nowrap hover:shadow-[inset_0_0_0_1px_var(--color-line-strong)] data-[state=open]:shadow-[inset_0_0_0_1px_var(--color-line-strong)] ${ROW_LOOK[status]}`
            : '-mx-1.5 flex h-8 flex-1 items-center gap-2 rounded-control px-1.5 text-ui text-ink hover:bg-hover max-lg:tap'
        }
      >
        {STATUS_LABEL[status]}
        {row ? (
          <ExpandIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
        ) : (
          <EditIcon size={14} aria-hidden="true" className="ml-auto shrink-0 text-muted" />
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent
          align="start"
          sideOffset={4}
          className={MENU_SURFACE}
          // Drawn elsewhere, its clicks still reach the row it belongs to, which would open.
          onClick={(e) => e.stopPropagation()}
        >
          <StatusItems status={status} onPick={onPick} />
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** The statuses as a menu's items, the one it has ticked. */
export function StatusItems({
  status,
  onPick,
}: {
  status: TaskStatus
  onPick: (next: TaskStatus) => void
}) {
  return TASK_STATUSES.map((s) => (
    <DropdownMenu.Item
      key={s}
      onSelect={() => {
        // Picking the current status writes nothing.
        if (s !== status) onPick(s)
      }}
      className={MENU_ITEM}
    >
      <span aria-hidden="true" className="flex">
        <StatusMark status={s} />
      </span>
      {STATUS_LABEL[s]}
      {s === status && <MenuTick />}
    </DropdownMenu.Item>
  ))
}
