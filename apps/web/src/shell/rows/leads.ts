import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'

/** A deadline at 23:59 is due by the end of its day: it has a day and no time. */
const END_OF_DAY = '23:59'

/** The clock a deadline today is due at; null on any other day, and by the end of today. */
export function dueTodayAt(dueAt: string | null, today: string, tz: string): string | null {
  if (!dueAt) return null
  const due = new TZDate(new Date(dueAt), tz)
  const clock = format(due, 'HH:mm')
  return format(due, 'yyyy-MM-dd') === today && clock !== END_OF_DAY ? clock : null
}
