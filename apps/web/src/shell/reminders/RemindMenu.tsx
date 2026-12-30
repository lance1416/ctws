import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery } from '@tanstack/react-query'
import { ActionMenu } from '../../platform/ui/ActionMenu'
import { shortDay, weekdayDay } from '../../platform/time/dates'
import { KEY } from '../../platform/ui/buttonStyles'
import { CloseIcon, OpenFullIcon, PLACE_ICON, RemindIcon } from '../../platform/ui/icons'
import { isFirstRead } from '../../platform/http/gone'
import { useHoldsBelow } from '../../platform/ui/InOrder'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { useAccountToday } from '../auth'
import { useOpenFull } from '../inspector'
import type { Subject } from '../layout/subject'
import { type Own, reminderOfQuery } from './api'
import { useRemind } from './remind'
import { useReminderWrites } from './writes'

/** "Remind me…" in a thing's "…" menu. */
export function RemindItem({ thing }: { thing: Subject }) {
  const remind = useRemind()
  return (
    <DropdownMenu.Item onSelect={() => remind(thing)} className={MENU_ITEM}>
      <RemindIcon size={14} aria-hidden="true" className="text-muted" />
      <span className="flex-1">Remind me…</span>
      <kbd className={`${KEY} max-lg:hidden`}>R</kbd>
    </DropdownMenu.Item>
  )
}

/**
 * A "…" holding only "Remind me…", and in a phone's sheet the full page, on a head that has no
 * other menu.
 */
export function RemindMore({ thing, className = '' }: { thing: Subject; className?: string }) {
  const openFull = useOpenFull()
  const remind = useRemind()
  return (
    <ActionMenu
      label="More"
      className={className}
      about={{ title: thing.title }}
      groups={[
        [
          ...(openFull ? [{ label: 'Open full page', icon: OpenFullIcon, run: openFull }] : []),
          { label: 'Remind me…', icon: RemindIcon, keys: 'R', run: () => remind(thing) },
        ],
      ]}
    />
  )
}

/**
 * The thing's reminder in its head, after its other tags: the day it comes up and what it is about,
 * cut where it does not fit. Pressed, it says both in full, and changes or removes it.
 */
export function ReminderChip({ thing, className = '' }: { thing: Subject; className?: string }) {
  const read = useQuery(reminderOfQuery(thing))
  useHoldsBelow(isFirstRead(read))
  const r = read.data
  return r ? <Chip thing={thing} reminder={r} className={className} /> : null
}

function Chip({
  thing,
  reminder: r,
  className,
}: {
  thing: Subject
  reminder: Own
  className: string
}) {
  const today = useAccountToday()
  const remind = useRemind()
  const writes = useReminderWrites()
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        data-reminder-chip
        className={`inline-flex h-5.5 max-w-[min(100%,18rem)] min-w-0 shrink-0 items-center gap-1 rounded-control bg-warn-bg px-2 text-meta font-medium text-warn-t hover:brightness-95 max-lg:tap ${className}`}
      >
        <RemindIcon size={12} aria-hidden="true" className="shrink-0" />
        <span className="truncate">
          Reminder on {shortDay(r.onDay, today)}
          {r.why && `: ${r.why}`}
        </span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={4} className={`${MENU_SURFACE} w-64`}>
          <DropdownMenu.Label className="flex flex-col gap-0.5 border-b border-line px-2 pt-1.5 pb-2.5 mb-1">
            <span className="text-ui font-medium text-ink">{weekdayDay(r.onDay, today)}</span>
            {r.why && <span className="text-meta wrap-anywhere text-muted">{r.why}</span>}
          </DropdownMenu.Label>
          <DropdownMenu.Item onSelect={() => remind(thing)} className={MENU_ITEM}>
            <PLACE_ICON.calendar size={14} aria-hidden="true" className="text-muted" />
            Change…
          </DropdownMenu.Item>
          <DropdownMenu.Item
            onSelect={() => writes.dismiss(r.on, r, 'Reminder removed')}
            className={MENU_ITEM}
          >
            <CloseIcon size={14} aria-hidden="true" className="text-muted" />
            Remove reminder
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
