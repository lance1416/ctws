import type { ReadyTaskResponse, TaskId, TodayTaskResponse } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef } from 'react'
import { nextMonday } from '../../../../platform/time/dates'
import { useSaveGate } from '../../../../platform/http/online'
import { BUTTON, GATED } from '../../../../platform/ui/buttonStyles'
import { ExpandIcon } from '../../../../platform/ui/icons'
import { focusAfterSaved } from '../../../../platform/ui/focusAfter'
import { MenuContent } from '../../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../../platform/ui/menuSurface'
import { DayPickButton } from '../../../../shell/dates'
import { RowAction } from '../../components/RowAction'
import { useTaskActions } from '../../hooks/useTaskActions'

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
  verb = 'Plan',
}: {
  task: Pick<TodayTaskResponse, 'id' | 'title'>
  day: string
  onMove: (id: TaskId, to: string) => void
  /** Late, it can be planned for today too; what today did not touch goes on from tomorrow. */
  late?: boolean
  /** What a screen reader hears: a plan given, or one that has a day moved. */
  verb?: 'Plan' | 'Move'
}) {
  const save = useSaveGate()
  const toDay = verb === 'Move' ? 'to' : 'for'
  return (
    // The picker's inset given back: its icon ends where the row's other last things end.
    <span className="-mr-1.5 inline-flex items-center gap-1 max-lg:gap-2">
      {planDays(day)
        .slice(late ? 0 : 1)
        .map((d) => (
          <button
            key={d.label}
            type="button"
            onClick={save.gate(() => onMove(task.id, d.to))}
            {...save.props}
            aria-label={`${verb} “${task.title}” ${toDay} ${d.label === 'Mon' ? 'next Monday' : d.label.toLocaleLowerCase()}`}
            className={`inline-flex h-6.5 items-center rounded-control border border-line bg-panel px-2 text-meta font-medium text-ink hover:bg-hover max-lg:h-11 max-lg:min-w-11 max-lg:justify-center max-lg:px-3 max-lg:text-ui ${GATED}`}
          >
            {d.label}
          </button>
        ))}
      <DayPickButton
        label={`${verb} “${task.title}” ${toDay} another day`}
        today={day}
        onPick={(to) => onMove(task.id, to)}
      />
    </span>
  )
}

/** A row of Ready to start: planned for today, or started. */
export function ReadyActions({
  task,
  day,
  done,
}: {
  task: Pick<ReadyTaskResponse, 'id' | 'title'>
  day: string
  /** On the task's own page, where there is no next row: what follows once it is saved. */
  done?: (() => void) | undefined
}) {
  const actions = useTaskActions()
  const at = useRef<HTMLSpanElement>(null)
  return (
    <span ref={at} className="inline-flex items-center gap-1.5">
      <RowAction
        data-plan-today=""
        label={`Plan “${task.title}” for today`}
        onPress={() => {
          const next = done ?? focusAfterSaved(at.current!.closest('li'), '[data-plan-today]')
          actions.patch(task.id, { scheduledOn: day }, next)
        }}
      >
        Plan
      </RowAction>
      <RowAction
        label={`Start “${task.title}”`}
        onPress={() => actions.setStatus(task.id, 'in_progress', done)}
      >
        Start
      </RowAction>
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
