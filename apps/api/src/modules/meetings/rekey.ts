import { DAY_MS, ruleEndDay, ruleEndingAt } from '@ctws/contracts'
import { addDays } from '@ctws/core'
import type { LocalTime } from '../../platform/zone'
import {
  canShift,
  endedBefore,
  type Exception,
  firstFrom,
  isMonthly,
  keysMade,
  lastKey,
  type Series,
  shiftedRule,
} from './occurrences'

/**
 * A change of when a series falls, and where it takes what is kept under each of its dates. A
 * date of a series is known by the time the rule gives it (`recurrenceId`), so a new time or rule
 * renames every date, and the notes, cancellations and moves kept by the old names go with them.
 */

const dateOf = (at: LocalTime) => at.slice(0, 10)
const clockOf = (at: LocalTime) => at.slice(11)
const monthOf = (at: LocalTime) => Number(at.slice(0, 4)) * 12 + Number(at.slice(5, 7)) - 1
const daysFrom = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY_MS

/** `day` of the month counted as `monthOf` does, or null where that month is shorter. */
function dayIn(month: number, day: number): string | null {
  const [y, m] = [Math.floor(month / 12), (month % 12) + 1]
  const at = new Date(Date.UTC(y, m - 1, day))
  return at.getUTCDate() === day ? at.toISOString().slice(0, 10) : null
}

/** The meeting that was edited: its date, where it was shown, and where it was put. */
export type Edited = { at: LocalTime; shown: LocalTime; to: LocalTime }

export type Plan = {
  startsLocal: LocalTime
  rrule: string | null
  /** The date that was at `key`, as it is named now; null where a month has no such day. */
  moved: (key: LocalTime) => LocalTime | null
}

/**
 * Where a series goes: every date by as many days as the edited one, from its own date to the
 * day typed, and to the time typed where that was changed. `rrule` is the rule sent, undefined
 * where none was; `from` the first date the change reaches.
 */
export function plan(
  old: Series,
  rrule: string | null | undefined,
  edited: Edited | null,
  from: LocalTime,
): Plan {
  const redated = edited !== null && dateOf(edited.to) !== dateOf(edited.shown)
  const retimed = edited !== null && clockOf(edited.to) !== clockOf(edited.shown)
  // A rule whose dates cannot all move alike keeps them.
  const days = redated && canShift(old.rrule) ? daysFrom(dateOf(edited.at), dateOf(edited.to)) : 0
  const monthly = days !== 0 && isMonthly(old.rrule) && (rrule === undefined || isMonthly(rrule))
  const months = monthly ? monthOf(edited!.to) - monthOf(edited!.at) : 0
  const dayOfMonth = edited ? Number(edited.to.slice(8, 10)) : 0

  const moved = (key: LocalTime) => {
    const date = monthly
      ? dayIn(monthOf(key) + months, dayOfMonth)
      : days
        ? addDays(dateOf(key), days)
        : dateOf(key)
    return date && `${date}T${retimed ? clockOf(edited.to) : clockOf(key)}`
  }

  let next = rrule !== undefined ? rrule : old.rrule
  if (rrule === undefined && days && next) next = shiftedRule(next, days, dayOfMonth)
  if (next && old.rrule) next = keepingEnd(old, old.rrule, next, days, moved)

  const unshifted = `${dateOf(from)}T${retimed ? clockOf(edited.to) : clockOf(from)}`
  let startsLocal = unshifted
  if (days || rrule !== undefined) {
    // A month with no such day is passed over: from its first day, the rule finds the next.
    const candidate = monthly
      ? `${dayIn(monthOf(from) + months, 1)}T${clockOf(unshifted)}`
      : (moved(from) ?? unshifted)
    startsLocal = next ? (firstFrom(next, candidate) ?? candidate) : candidate
  }
  return { startsLocal, rrule: next, moved }
}

/**
 * An end that was not changed moves with the meetings: a day chosen as the end stays as far after
 * the last meeting, and a series cut at a split still stops before it.
 */
function keepingEnd(
  old: Series,
  was: string,
  next: string,
  days: number,
  moved: Plan['moved'],
): string {
  const end = ruleEndDay(was)
  if (end === null || ruleEndDay(next) !== end) return next
  const last = lastKey(old)
  if (last === null) return next
  const to = moved(last)
  if (/UNTIL=\d{8}T235959Z/i.test(was)) {
    const day = to ? addDays(dateOf(to), daysFrom(dateOf(last), end)) : addDays(end, days)
    return ruleEndingAt(next, `${day}T23:59:59`)
  }
  return to ? ruleEndingAt(next, `${to}:00`) : next
}

/**
 * The rule of a part that another takes over from at `stop`, once a rule is sent for it or its days
 * are moved from `start`: with a rule it goes up to there, as it did, and it never goes on beside the
 * next one. An end chosen before that one ends it.
 */
export function keptBefore(
  stop: LocalTime | null,
  old: Series,
  start: LocalTime,
  sent: string | null | undefined,
  next: Pick<Series, 'startsLocal' | 'rrule'>,
): string | null {
  if (!stop || !next.rrule || (!sent && next.startsLocal === start)) return next.rrule
  const end = ruleEndDay(sent ?? null)
  const isSplits = end !== null && end === ruleEndDay(old.rrule) && endsAt(old, stop)
  const isKept = !sent || (end !== null && end < dateOf(stop) && !isSplits)
  const series = {
    ...old,
    ...next,
    rrule: isKept ? next.rrule : ruleEndingAt(next.rrule, null),
  }
  const last = lastKey(series)
  return last !== null && last < stop ? series.rrule : endingBefore(series, stop)
}

/** Whether a series has every date it could have before `stop`: the split ended it, nobody did. */
const endsAt = (series: Series, stop: LocalTime): boolean =>
  endedBefore({ ...series, rrule: ruleEndingAt(series.rrule!, null) }, stop) ===
  endedBefore(series, stop)

/** Its rule with no date from `stop` on; its first stays, wherever it was put. */
const endingBefore = (series: Series, stop: LocalTime): string =>
  series.startsLocal < stop
    ? endedBefore(series, stop)
    : ruleEndingAt(series.rrule!, `${series.startsLocal}:00`)

/** What is kept under a series' dates, as it is after a change. */
export type Kept = Readonly<{
  exceptions: Exception[]
  /** The exceptions whose date is gone. */
  lost: Exception[]
  notes: { id: string; occurrenceId: LocalTime | null }[]
}>

/**
 * Moves what is kept under a series' dates to their new names. An exception whose date is gone
 * goes with it. A note never goes: one with no date to move to keeps the name it has, unless the
 * series has a meeting under it or another note took it, and then it is the series' own.
 */
export function rekey(
  old: Series,
  next: Series,
  moved: Plan['moved'],
  exceptions: readonly Exception[],
  notes: Kept['notes'],
): Kept {
  const keys = [
    ...exceptions.map((e) => e.recurrenceId),
    ...notes.flatMap((n) => n.occurrenceId ?? []),
  ]
  const had = keysMade(old, keys)
  const targets = keys.flatMap((key) => (had.has(key) ? (moved(key) ?? []) : []))
  const has = keysMade(next, [...targets, ...keys])
  const target = (key: LocalTime) => {
    const to = had.has(key) ? moved(key) : null
    return to && has.has(to) ? to : null
  }
  const taken = new Set(notes.flatMap((n) => (n.occurrenceId && target(n.occurrenceId)) || []))
  return {
    lost: exceptions.filter((e) => target(e.recurrenceId) === null),
    exceptions: exceptions.flatMap((e) => {
      const to = target(e.recurrenceId)
      if (!to) return []
      // Its own time stays; one that is now the rule's is no move at all.
      return [{ ...e, recurrenceId: to, startsLocal: e.startsLocal === to ? null : e.startsLocal }]
    }),
    notes: notes.map((n) => {
      const key = n.occurrenceId
      if (!key) return n
      const to = target(key)
      if (to) return { ...n, occurrenceId: to }
      const clashes = taken.has(key) || (had.has(key) && has.has(key))
      return clashes ? { ...n, occurrenceId: null } : n
    }),
  }
}
