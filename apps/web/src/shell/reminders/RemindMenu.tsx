import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery } from '@tanstack/react-query'
import { shortDay, weekdayDay } from '../../platform/time/dates'
import { ICON_BUTTON, KEY } from '../../platform/ui/buttonStyles'
import { CloseIcon, MoreIcon, OpenFullIcon, PLACE_ICON, RemindIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { useAccountToday } from '../auth'
import { useOpenFull } from '../inspector'
import type { Subject } from '../layout/subject'
import { reminderOfQuery, type Set } from './api'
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
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        aria-label="More"
        title="More"
        className={`${ICON_BUTTON} shrink-0 ${className}`}
      >
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
          {openFull && (
            <DropdownMenu.Item onSelect={openFull} className={MENU_ITEM}>
              <OpenFullIcon size={14} aria-hidden="true" className="text-muted" />
              Open full page
            </DropdownMenu.Item>
          )}
          <RemindItem thing={thing} />
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/**
 * The thing's reminder in its head, after its other tags: the day it comes up. Pressed, it says
 * the day and the line, and changes or removes it.
 */
export function ReminderChip({ thing, className = '' }: { thing: Subject; className?: string }) {
  const r = useQuery(reminderOfQuery(thing)).data
  return r ? <Chip thing={thing} reminder={r} className={className} /> : null
}

function Chip({
  thing,
  reminder: r,
  className,
}: {
  thing: Subject
  reminder: Set
  className: string
}) {
  const today = useAccountToday()
  const remind = useRemind()
  const writes = useReminderWrites()
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        data-reminder-chip
        className={`inline-flex h-5.5 shrink-0 items-center gap-1 rounded-control bg-warn-bg px-2 text-meta font-medium text-warn-t hover:brightness-95 max-lg:tap ${className}`}
      >
        <RemindIcon size={12} aria-hidden="true" />
        Reminder on {shortDay(r.onDay, today)}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={4} className={`${MENU_SURFACE} w-64`}>
          <DropdownMenu.Label className="flex flex-col gap-0.5 border-b border-line px-2 pt-1.5 pb-2.5 mb-1">
            <span className="text-ui font-medium text-ink">{weekdayDay(r.onDay, today)}</span>
            {r.why && <span className="text-meta text-muted">{r.why}</span>}
          </DropdownMenu.Label>
          <DropdownMenu.Item onSelect={() => remind(thing)} className={MENU_ITEM}>
            <PLACE_ICON.calendar size={14} aria-hidden="true" className="text-muted" />
            Change…
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => writes.dismiss(thing, today)} className={MENU_ITEM}>
            <CloseIcon size={14} aria-hidden="true" className="text-muted" />
            Remove reminder
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** "Remind me…" as a row of a phone's "…" sheet, which closes as the dialog opens. */
export function RemindSheetRow({ thing, onPicked }: { thing: Subject; onPicked: () => void }) {
  const remind = useRemind()
  return (
    <button
      type="button"
      onClick={() => {
        onPicked()
        remind(thing)
      }}
      className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-prose text-ink active:bg-hover"
    >
      <RemindIcon size={18} aria-hidden="true" className="text-muted" />
      Remind me…
    </button>
  )
}
