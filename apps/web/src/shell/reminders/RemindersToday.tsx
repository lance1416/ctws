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
import { Waiting } from '../../platform/ui/Waiting'
import { SwipeRow } from '../../platform/ui/SwipeRow'
import { DayPickButton } from '../dates/DayPickButton'
import { AllInInspector, AmongContext, ListHead, useShowInInspector } from '../inspector'
import { useAccountToday } from '../auth'
import type { InspectorList } from '../contract'
import { useRegistry } from '../registry'
import { useSaysEmpty } from '../rows'
import { remindersQuery, type Reminder } from './api'
import { useRemind } from './remind'
import { useReminderWrites } from './writes'

const BADGE = { icon: RemindIcon, tint: 'bg-warn-bg text-warn-t' }

/** Today's Reminders names its full list by this. */
const REMINDERS = 'today-reminders'

/** Said for the count while every one is for a later day. */
const NONE_TODAY = 'None for today'

/** A block's rows before the way to all. */
const SHOWN = 5

/** The way to all, a row at the block's foot. */
const ALL_ROW =
  'flex h-9 max-lg:h-11 w-full items-center border-t border-line px-4 text-ui text-muted hover:bg-hover hover:text-ink'

/** A finished task keeps its reminder, struck through. */
const finished = (r: Reminder) =>
  r.object.type === 'task' &&
  (FINISHED_TASK_STATUSES as readonly string[]).includes(r.object.status)

/** The reminders, and of them those whose day has come by `today`. */
function useReminders(today: string) {
  const all = useQuery(remindersQuery)
  const due = (all.data ?? []).filter((r) => r.onDay <= today)
  return { all, count: all.data?.length ?? 0, due, shown: due.slice(0, SHOWN) }
}

/** The way to every reminder, where the block does not show them all. */
const allOf = ({ count, shown }: { count: number; shown: readonly Reminder[] }) =>
  count > shown.length && (
    <AllInInspector
      list={REMINDERS}
      of="reminders"
      count={count}
      className={`${ALL_ROW} ${shown.length === 0 ? 'border-t-0' : ''}`}
    />
  )

/** What they are of, for previous and next along them. */
const thingsOf = (reminders: readonly Reminder[]) =>
  reminders.map(({ object }) => ({ type: object.type, id: object.id }))

const keyOf = (r: Reminder) => `${r.object.type}:${r.object.id}`

/**
 * Reminders on Today: every thing whose day has come and is not yet dismissed, after Follow up,
 * and the way to those still to come. Each says what it is, the line it was set with and the day it
 * was set for; Later picks another day, Dismiss takes it away and the thing is not touched.
 */
export function RemindersToday({ today }: { today: string }) {
  const reminders = useReminders(today)
  const { all, count, due, shown } = reminders
  const none = all.data !== undefined && count === 0
  useSaysEmpty(none)
  if (isUnread(all))
    return (
      <Block badge={BADGE} title="Reminders">
        <BlockFailed what="reminders" onRetry={() => void all.refetch()} />
      </Block>
    )
  if (none) return null
  return (
    <Block badge={BADGE} title="Reminders" count={due.length || NONE_TODAY}>
      {shown.length > 0 && (
        <AmongContext.Provider value={thingsOf(shown)}>
          <ul aria-label="Reminders" className="flex flex-col">
            {shown.map((r) => (
              <ReminderRow key={keyOf(r)} reminder={r} today={today} />
            ))}
          </ul>
        </AmongContext.Provider>
      )}
      {allOf(reminders)}
    </Block>
  )
}

/** Every reminder, those still to come too, in the inspector beside any page. */
function RemindersList() {
  const today = useAccountToday()
  const { all } = useReminders(today)
  return (
    <>
      <ListHead badge={BADGE} title="All reminders" count={all.data?.length} />
      {all.isPending && <Waiting />}
      {isUnread(all) && <BlockFailed what="reminders" onRetry={() => void all.refetch()} />}
      {all.data?.length === 0 && <p className="p-3 text-ui text-muted">No reminders.</p>}
      <AmongContext.Provider value={thingsOf(all.data ?? [])}>
        <ul aria-label="All reminders" className="flex flex-col">
          {all.data?.map((r) => (
            <ReminderRow key={keyOf(r)} reminder={r} today={today} stays />
          ))}
        </ul>
      </AmongContext.Provider>
    </>
  )
}

/** What a phone's More says beside Reminders: all of them, as the list it opens. */
export function RemindersCount() {
  const { data } = useQuery(remindersQuery)
  return data ? <span data-count>{data.length}</span> : null
}

export const remindersList: InspectorList = {
  name: REMINDERS,
  label: 'Reminders',
  icon: RemindIcon,
  Body: RemindersList,
}

/** A phone's Today: the same rows, drawn only when there is a reminder, or that is not known. */
export function RemindersPhone({ today }: { today: string }) {
  const reminders = useReminders(today)
  const { all, count, due, shown } = reminders
  useSaysEmpty(all.data !== undefined && count === 0)
  const icon = <RemindIcon size={14} className="text-warn-t" />
  if (isUnread(all))
    return (
      <PhoneSection icon={icon} title="Reminders">
        <li>
          <BlockFailed what="reminders" onRetry={() => void all.refetch()} />
        </li>
      </PhoneSection>
    )
  if (count === 0) return null
  return (
    <PhoneSection
      icon={icon}
      title="Reminders"
      count={due.length || NONE_TODAY}
      foot={allOf(reminders)}
    >
      {shown.map((r) => (
        <ReminderRow key={keyOf(r)} reminder={r} today={today} />
      ))}
    </PhoneSection>
  )
}

function ReminderRow({
  reminder: r,
  today,
  stays = false,
}: {
  reminder: Reminder
  today: string
  /** In the full list, which keeps it when it is set for a later day. */
  stays?: boolean
}) {
  const registry = useRegistry()
  const show = useShowInInspector()
  const writes = useReminderWrites()
  const remind = useRemind()
  const thing = { type: r.object.type, id: r.object.id, title: r.object.title }
  const Mark = registry.relationFor(thing.type).Mark
  const Icon = KIND_ICON[thing.type]
  const later = (onDay: string) => writes.set(thing, { onDay, why: r.why })
  const row = useRef<HTMLLIElement>(null)
  // Dismissed, the row goes and its buttons with it: the focus goes on to the next.
  const next = useRef<(() => void) | null>(null)
  const dismiss = () => {
    const go = focusAfter(row.current)
    if (writes.dismiss(thing, r)) next.current = go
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
                className={`line-clamp-2 wrap-anywhere text-ui max-lg:text-row ${done ? 'text-muted line-through' : 'text-ink'}`}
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
                className={`${ICON_BUTTON} -mr-3 lg:hidden`}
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
              {...(!stays && { leaves: row })}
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
