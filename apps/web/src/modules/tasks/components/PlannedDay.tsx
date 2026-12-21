import { addDays } from '@ctws/core/day'
import { nearDay, shortDay, weekdayOf } from '../../../platform/time/dates'
import { PLACE_ICON } from '../../../platform/ui/icons'

const Calendar = PLACE_ICON.calendar

/**
 * The day a task is planned for, in a list: grey beside the deadline's flag, today's in ink. A day
 * gone by is no alarm, as the plan carries over.
 */
export function PlannedDay({ day, today }: { day: string; today: string }) {
  const soon = day > today && day <= addDays(today, 6)
  return (
    <span
      data-row-planned
      className={`inline-flex items-center gap-1 text-meta whitespace-nowrap tabular-nums ${
        day === today ? 'font-medium text-ink' : 'text-muted'
      }`}
    >
      <span className="sr-only">Planned </span>
      <Calendar size={12} aria-hidden="true" className="shrink-0" />
      {nearDay(day, today) ?? (soon ? weekdayOf(day, true) : shortDay(day, today))}
    </span>
  )
}
