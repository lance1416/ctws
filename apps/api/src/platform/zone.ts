import { DAY_MS } from '@ctws/contracts'
import { addDays } from '@ctws/core'
import { TZDate } from '@date-fns/tz'

/** A wall-clock time with no zone, `YYYY-MM-DDTHH:mm`: a meeting's local start, an occurrence's id. */
export type LocalTime = string

const pad = (n: number) => String(n).padStart(2, '0')

function split(local: LocalTime): [number, number, number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!m) throw new Error(`not a local time: ${local}`)
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])]
}

/**
 * The instant a wall clock names in a zone, as RFC 5545 reads it: a time skipped by
 * spring-forward resolves to the instant after the jump, and one that autumn has twice to the
 * first of the two.
 */
export function instantOf(local: LocalTime, timeZone: string): Date {
  const [y, m, d, hh, mm] = split(local)
  const at = new TZDate(y, m - 1, d, hh, mm, 0, 0, timeZone)
  // Minutes west of Greenwich: more now than a day ago where the clocks have gone back since.
  const back =
    at.getTimezoneOffset() - new TZDate(at.getTime() - DAY_MS, timeZone).getTimezoneOffset()
  if (back > 0) {
    const first = new Date(at.getTime() - back * 60_000)
    if (localOf(first, timeZone) === local) return first
  }
  return new Date(at.getTime())
}

/** The wall clock an instant shows in a zone; the inverse of `instantOf`. */
export function localOf(instant: Date, timeZone: string): LocalTime {
  const at = new TZDate(instant, timeZone)
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}`
  )
}

/**
 * The instants of the days `from` to `to` in a zone, both included, or up to now where that is
 * sooner: what has not happened yet is not of the day. Half open, so now itself is let in by the
 * next millisecond.
 */
export function daysUpTo(from: string, to: string, timeZone: string, now: Date) {
  const start = instantOf(`${from}T00:00`, timeZone)
  const end = instantOf(`${addDays(to, 1)}T00:00`, timeZone)
  const justAfterNow = new Date(now.getTime() + 1)
  return { from: start, to: end < justAfterNow ? end : justAfterNow }
}
