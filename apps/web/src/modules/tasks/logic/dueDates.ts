import type { TaskStatus } from '@ctws/contracts'
import { isFinished } from './status'
import { TZDate } from '@date-fns/tz'
import { differenceInCalendarDays, set } from 'date-fns'
import {
  dayEndIso,
  dayPhrase,
  daysAgoIn,
  fromDayTimeInput,
  toDayTimeInput,
  utcIso,
  ymd,
} from '../../../platform/time/dates'

/**
 * "N days late", in calendar days: a task due late yesterday is 1 day late, whatever the hour.
 * Only asked once the deadline's day has gone.
 */
export function overdueLabel(dueIso: string, timeZone: string, now: Date): string {
  const days = differenceInCalendarDays(
    new TZDate(now, timeZone),
    new TZDate(new Date(dueIso), timeZone),
  )
  return `${days} day${days === 1 ? '' : 's'} late`
}

/** A deadline as a day menu has it: its day, and its time unless it is the end of the day. */
export function dueParts(dueAt: string | null, timeZone: string) {
  if (!dueAt) return { value: null, time: null }
  const [day, time] = toDayTimeInput(dueAt, timeZone).split('T') as [string, string]
  return { value: day, time: time === '23:59' ? null : time }
}

/** The deadline a day menu gives, on the account's clock: with no time, the end of its day. */
export function dueFrom(
  next: { day: string; time: string | null } | null,
  timeZone: string,
): string | null {
  if (!next) return null
  return next.time
    ? fromDayTimeInput(`${next.day}T${next.time}`, timeZone)
    : dayEndIso(next.day, timeZone)
}

/** How long a task has sat in the inbox, counted in days. */
export function capturedLabel(createdIso: string, timeZone: string, now: Date): string {
  const days = daysAgoIn(createdIso, timeZone, now)
  if (days <= 0) return 'Captured today'
  if (days === 1) return 'Captured yesterday'
  return `Captured ${days} days ago`
}

/** An instant in the app's own words, "Tomorrow, 14:30", on the account's calendar and clock. */
export function instantPhrase(iso: string, today: string, timeZone: string): string {
  const [day, clock] = toDayTimeInput(iso, timeZone).split('T') as [string, string]
  return `${dayPhrase(day, today)}, ${clock}`
}

/** A deadline moved to another day, keeping its time of day in `timeZone`. */
export function moveDueToDay(dueIso: string, day: string, timeZone: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return utcIso(set(new TZDate(new Date(dueIso), timeZone), { year: y, month: m - 1, date: d }))
}

/**
 * How late an unfinished task is -- "2 days late" -- once its deadline's day has gone: the
 * server's rule, in the account's zone. Null for a finished task, however late it was.
 */
export function lateNote(
  t: { status: TaskStatus; dueAt: string | null },
  timeZone: string,
  now: Date,
): string | null {
  if (isFinished(t.status) || !t.dueAt) return null
  return ymd(new Date(t.dueAt), timeZone) < ymd(now, timeZone)
    ? overdueLabel(t.dueAt, timeZone, now)
    : null
}
