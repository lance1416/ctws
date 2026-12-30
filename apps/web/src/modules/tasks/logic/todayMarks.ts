import { addDays } from '@ctws/core/day'
import { monthDay, shortDay, weekdayOf, ymd } from '../../../platform/time/dates'
import { type DueTone, dueTone } from '../../../platform/time/dueTone'

/** The fourth column of a Today row: when it is due, and how loudly. */
export type DueMark = { text: string; tone: DueTone }

/**
 * A deadline as a Today row says it: "Due today", "Tomorrow", a weekday within the week, a date
 * after that, "7 days late" once missed. `today` is given; nothing here reads the clock.
 */
export function dueMark(dueAt: string | null, today: string, timeZone: string): DueMark | null {
  if (!dueAt) return null
  const day = ymd(new Date(dueAt), timeZone)
  const tone = dueTone(day, today)
  if (day < today) {
    const late = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000)
    return { text: `${late} day${late === 1 ? '' : 's'} late`, tone }
  }
  if (day === today) return { text: 'Due today', tone }
  if (day === addDays(today, 1)) return { text: 'Tomorrow', tone }
  const text = day <= addDays(today, 6) ? weekdayOf(day, true) : shortDay(day, today)
  return { text, tone }
}

/**
 * "Not done on Sun": the day a plan was for, a weekday within the week, else its date. Without
 * `year` where a row has no room for one.
 */
export function notDoneOn(planned: string, today: string, { year = true } = {}): string {
  const date = year ? shortDay(planned, today) : monthDay(planned)
  return `Not done on ${planned >= addDays(today, -6) ? weekdayOf(planned, true) : date}`
}
