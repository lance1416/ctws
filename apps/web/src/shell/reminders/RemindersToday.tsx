import { addDays } from '@ctws/core'
import { FINISHED_TASK_STATUSES } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { isUnread } from '../../platform/http/gone'
import { shortDay } from '../../platform/time/dates'
import { Block, BlockFailed } from '../../platform/ui/Block'
import { ICON_BUTTON, SWIPE } from '../../platform/ui/buttonStyles'
import { focusAfter } from '../../platform/ui/focusAfter'
import { CloseIcon, KIND_ICON, MoreIcon, PLACE_ICON, RemindIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { PhoneSection } from '../../platform/ui/PhoneSection'
import { SwipeRow } from '../../platform/ui/SwipeRow'
import { DayPickButton } from '../dates/DayPickButton'
import { AllInInspector, ListHead, useShowInInspector } from '../inspector'
import { useAccountToday } from '../auth'
import type { InspectorList } from '../contract'
import { useRegistry } from '../registry'
import { useSaysEmpty } from '../rows'
import { dueRemindersQuery, type Reminder } from './api'
import { useRemind } from './remind'
import { useReminderWrites } from './writes'

const BADGE = { icon: RemindIcon, tint: 'bg-warn-bg text-warn-t' }

/** Today's Reminders names its full list by this. */
const REMINDERS = 'today-reminders'

/** A block's rows before its "All N". */
const SHOWN = 5

/** A block's "All N", a row at its foot. */
const ALL_ROW =
  'flex h-9 max-lg:h-11 w-full items-center border-t border-line px-4 text-ui text-muted hover:bg-hover hover:text-ink'

/** A finished task keeps its reminder, struck through. */
const finished = (r: Reminder) =>
  r.object.type === 'task' &&
  (FINISHED_TASK_STATUSES as readonly string[]).includes(r.object.status)

/**
 * Reminders on Today: every thing whose day has come and is not yet dismissed, after Follow up.
 * Each says what it is, the line it was set with and the day it was set for; Later picks another
 * day, Dismiss takes it away and the thing is not touched.
 */
export function RemindersToday({ today }: { today: string }) {
  const due = useQuery(dueRemindersQuery(today))
  const rows = due.data ?? []
  const none = due.isSuccess && rows.length === 0
  useSaysEmpty(none)
  if (isUnread(due))
    return (
      <Block badge={BADGE} title="Reminders">
        <BlockFailed what="reminders" onRetry={() => void due.refetch()} />
      </Block>
    )
  if (none) return null
  return (
    <Block badge={BADGE} title="Reminders" count={rows.length}>
      <ul aria-label="Reminders" className="flex flex-col">
        {rows.slice(0, SHOWN).map((r) => (
          <ReminderRow key={`${r.object.type}:${r.object.id}`} reminder={r} today={today} />
        ))}
      </ul>
      {rows.length > SHOWN && (
        <AllInInspector list={REMINDERS} count={rows.length} className={ALL_ROW} />
      )}
    </Block>
  )
}

/** The whole of Reminders, in the inspector beside Today. */
function RemindersList() {
  const today = useAccountToday()
  const due = useQuery(dueRemindersQuery(today))
  const rows = due.data ?? []
  return (
    <>
      <ListHead badge={BADGE} title="Reminders" count={due.data?.length} />
      {isUnread(due) && <BlockFailed what="reminders" onRetry={() => void due.refetch()} />}
      <ul aria-label="Reminders" className="flex flex-col">
        {rows.map((r) => (
          <ReminderRow key={`${r.object.type}:${r.object.id}`} reminder={r} today={today} />
        ))}
      </ul>
    </>
  )
}

export const remindersList: InspectorList = {
  name: REMINDERS,
  label: 'Today',
  icon: RemindIcon,
  Body: RemindersList,
}

/** A phone's Today: the same rows, drawn only when something has come up, or that is not known. */
export function RemindersPhone({ today }: { today: string }) {
  const due = useQuery(dueRemindersQuery(today))
  const rows = due.data ?? []
  useSaysEmpty(due.isSuccess && rows.length === 0)
  const icon = <RemindIcon size={14} className="text-warn-t" />
  if (isUnread(due))
    return (
      <PhoneSection icon={icon} title="Reminders">
        <li>
          <BlockFailed what="reminders" onRetry={() => void due.refetch()} />
        </li>
      </PhoneSection>
    )
  if (rows.length === 0) return null
  return (
    <PhoneSection
      icon={icon}
      title="Reminders"
      count={rows.length}
      foot={
        rows.length > SHOWN && (
          <AllInInspector list={REMINDERS} count={rows.length} className={ALL_ROW} />
        )
      }
    >
      {rows.slice(0, SHOWN).map((r) => (
        <ReminderRow key={`${r.object.type}:${r.object.id}`} reminder={r} today={today} />
      ))}
    </PhoneSection>
  )
}

function ReminderRow({ reminder: r, today }: { reminder: Reminder; today: string }) {
  const registry = useRegistry()
  const show = useShowInInspector()
  const writes = useReminderWrites()
  const remind = useRemind()
  const thing = { type: r.object.type, id: r.object.id, title: r.object.title }
  const Mark = registry.relationFor(thing.type).Mark
  const Icon = KIND_ICON[thing.type]
  const later = (onDay: string) => writes.set(thing, { onDay, why: r.why }, today)
  const row = useRef<HTMLLIElement>(null)
  // Dismissed, the row goes and its buttons with it: the focus goes on to the next.
  const next = useRef<(() => void) | null>(null)
  const dismiss = () => {
    const go = focusAfter(row.current)
    if (writes.dismiss(thing, today, r)) next.current = go
  }
  const goOn = () => {
    const go = next.current
    next.current = null
    go?.()
    return go !== null
  }
  const done = finished(r)
  return (
    <li
      ref={row}
      data-reminder={`${thing.type}:${thing.id}`}
      className="border-b border-line last:border-b-0"
    >
      <SwipeRow
        actions={[
          <button
            key="later"
            type="button"
            onClick={() => remind(thing)}
            aria-label={`Later: another day for ${thing.title}`}
            className={SWIPE.later}
          >
            <PLACE_ICON.calendar size={16} aria-hidden="true" />
            Later
          </button>,
          <button
            key="dismiss"
            type="button"
            onClick={() => {
              dismiss()
              goOn()
            }}
            aria-label={`Dismiss the reminder about ${thing.title}`}
            className={SWIPE.remove}
          >
            <CloseIcon size={16} aria-hidden="true" />
            Dismiss
          </button>,
        ]}
      >
        <div className="flex flex-col gap-2 px-3 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="mt-0.5 flex shrink-0">
              {Mark ? (
                <Mark thing={r.object} />
              ) : (
                <Icon size={16} aria-hidden="true" className="text-muted" />
              )}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.focus({ preventScroll: true })
                show({ type: thing.type, id: thing.id })
              }}
              className="flex min-w-0 flex-1 flex-col text-left max-lg:min-h-11"
            >
              <span
                title={thing.title}
                className={`truncate text-ui max-lg:text-row ${done ? 'text-muted line-through' : 'text-ink'}`}
              >
                {thing.title}
              </span>
              {r.why ? (
                <span className="truncate text-meta text-muted max-lg:text-row-sub">{r.why}</span>
              ) : (
                <span className="text-meta text-muted italic max-lg:hidden">No note</span>
              )}
              <span className="hidden text-row-sub text-muted max-lg:block">
                Set for {shortDay(r.onDay, today)}
              </span>
            </button>
            <span className="shrink-0 font-mono text-meta text-muted max-lg:hidden">
              Set for {shortDay(r.onDay, today)}
            </span>
            {/* On a phone, the swipe's two ways are in a menu as well. */}
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger
                aria-label={`More for the reminder about ${thing.title}`}
                className={`${ICON_BUTTON} hidden shrink-0 max-lg:flex`}
              >
                <MoreIcon size={16} aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <MenuContent
                  align="end"
                  sideOffset={4}
                  onCloseAutoFocus={(e) => {
                    if (goOn()) e.preventDefault()
                  }}
                  className={MENU_SURFACE}
                >
                  <DropdownMenu.Item onSelect={() => remind(thing)} className={MENU_ITEM}>
                    <PLACE_ICON.calendar size={14} aria-hidden="true" className="text-muted" />
                    Later…
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={dismiss} className={MENU_ITEM}>
                    <CloseIcon size={14} aria-hidden="true" className="text-muted" />
                    Dismiss
                  </DropdownMenu.Item>
                </MenuContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
          <div className="flex justify-end gap-2 max-lg:hidden">
            <DayPickButton
              label={`Later: another day for ${thing.title}`}
              text="Later"
              today={today}
              from={addDays(today, 1)}
              onPick={later}
              leaves={row}
            />
            <button
              type="button"
              onClick={() => {
                dismiss()
                goOn()
              }}
              className="inline-flex h-7 items-center rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover"
            >
              Dismiss
            </button>
          </div>
        </div>
      </SwipeRow>
    </li>
  )
}
