import type { TaskId, TodayTaskResponse } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { nextMonday } from '../../../../platform/time/dates'
import { useSaveGate } from '../../../../platform/http/online'
import { BUTTON, GATED } from '../../../../platform/ui/buttonStyles'
import { ExpandIcon } from '../../../../platform/ui/icons'
import { MenuContent } from '../../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../../platform/ui/menuSurface'
import { DayPickButton } from '../../../../shell/dates'

/** The days an overdue task is planned for in one press: today, tomorrow, next Monday. */
const planDays = (day: string) => [
  { label: 'Today', to: day },
  { label: 'Tomorrow', to: addDays(day, 1) },
  { label: 'Mon', to: nextMonday(day) },
]

/** An overdue row's action: plan it for a day, a press each, or another from the picker. */
export function PlanButtons({
  task,
  day,
  onMove,
  late = true,
}: {
  task: Pick<TodayTaskResponse, 'id' | 'title'>
  day: string
  onMove: (id: TaskId, to: string) => void
  /** Late, it can be planned for today too; what today did not touch goes on from tomorrow. */
  late?: boolean
}) {
  const save = useSaveGate()
  return (
    // The picker's inset given back: its icon ends where the row's other last things end.
    <span className="-mr-1.5 inline-flex items-center gap-1">
      {planDays(day)
        .slice(late ? 0 : 1)
        .map((d) => (
          <button
            key={d.label}
            type="button"
            onClick={save.gate(() => onMove(task.id, d.to))}
            {...save.props}
            aria-label={`Plan “${task.title}” for ${d.label === 'Mon' ? 'next Monday' : d.label.toLocaleLowerCase()}`}
            className={`inline-flex h-6.5 items-center rounded-control border border-line bg-panel px-2 text-meta font-medium text-ink hover:bg-hover max-lg:tap ${GATED}`}
          >
            {d.label}
          </button>
        ))}
      <DayPickButton
        label={`Plan “${task.title}” for another day`}
        today={day}
        onPick={(to) => onMove(task.id, to)}
      />
    </span>
  )
}

/** Overdue's head, past five: every one planned for the same day at once. */
export function MoveAllMenu({
  overdue,
  day,
  onMoveAll,
}: {
  overdue: readonly Pick<TodayTaskResponse, 'id' | 'children'>[]
  day: string
  onMoveAll: (ids: TaskId[], to: string) => void
}) {
  const save = useSaveGate()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        disabled={!save.online}
        title={save.props.title}
        className={`${BUTTON.small} h-7 px-2.5 text-meta`}
      >
        Move all to…
        <ExpandIcon size={12} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={6} className={MENU_SURFACE}>
          {planDays(day).map((d) => (
            <DropdownMenu.Item
              key={d.label}
              // A parent's plan is its children's.
              onSelect={() =>
                onMoveAll(
                  overdue.filter((t) => !t.children).map((t) => t.id),
                  d.to,
                )
              }
              className={MENU_ITEM}
            >
              {d.label === 'Mon' ? 'Next Monday' : d.label}
            </DropdownMenu.Item>
          ))}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
