import { addDays } from '@ctws/core/day'
import { clockTime } from '@ctws/core/clock'
import { shortDay, weekdayOf, ymd } from './dates'

/**
 * When a meeting starts, where things of every kind are listed: its time today ("Today 14:00"),
 * the weekday and time in the six days after ("Thu 14:00"), else the day ("Sep 30"), with its year
 * when it is another. A weekday is only ever one to come. On the reader's clock.
 */
export function meetingWhen(startsAt: string, timeZone: string, now: Date): string {
  const at = new Date(startsAt)
  const day = ymd(at, timeZone)
  const today = ymd(now, timeZone)
  if (day < today || day > addDays(today, 6)) return shortDay(day, today)
  return `${day === today ? 'Today' : weekdayOf(day, true)} ${clockTime(at, timeZone)}`
}
