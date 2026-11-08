import { readTaskRule, WEEKDAY_CODES, type Repeat } from '@ctws/contracts'
import { addDays, addMonths } from '@ctws/core/day'
import { shortDay, ymd } from '../../../platform/time/dates'

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

const ordinal = (d: number) => {
  const teen = d % 100 >= 11 && d % 100 <= 13
  return `${d}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] ?? 'th')}`
}
const parts = (day: string) => day.split('-').map(Number) as [number, number, number]
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

/** A rule the editor offers, as the rule the server keeps, and what it is called. */
export type RuleChoice = { rule: string; label: string }

/**
 * The rules offered for a task on `day`, named after it: the meeting's words, and Yearly, since a
 * task such as a renewal comes round once a year.
 */
export function ruleChoices(day: string): RuleChoice[] {
  const [, m, d] = parts(day)
  const w = weekdayOf(day)
  const code = WEEKDAY_CODES[w]!
  const name = WEEKDAY_NAMES[w]!
  return [
    { rule: 'FREQ=DAILY', label: 'Daily' },
    { rule: `FREQ=WEEKLY;BYDAY=${code}`, label: `Weekly on ${name}` },
    { rule: `FREQ=WEEKLY;INTERVAL=2;BYDAY=${code}`, label: `Every other ${name}` },
    { rule: `FREQ=MONTHLY;BYMONTHDAY=${d}`, label: `Monthly on the ${ordinal(d)}` },
    {
      rule: `FREQ=YEARLY;BYMONTH=${m};BYMONTHDAY=${d}`,
      label: `Yearly on ${MONTH_NAMES[m - 1]} ${d}`,
    },
  ]
}

/** A rule without its end, and the day it ends on, if it has one. */
export function splitUntil(rule: string): { rule: string; until: string | null } {
  const read = readTaskRule(rule)
  const until = typeof read === 'string' ? null : read.until
  const kept = rule
    .replace(/^RRULE:/i, '')
    .split(';')
    .filter((p) => !/^UNTIL=/i.test(p))
    .join(';')
  return { rule: kept, until }
}

/** The rule ending on `until`, its last day included, or running on when that is null. */
export const ruleUntil = (rule: string, until: string | null) =>
  until === null ? rule : `${rule};UNTIL=${until.replaceAll('-', '')}`

const UNIT_NAMES = { day: ['day', 'days'], week: ['week', 'weeks'], month: ['month', 'months'] }

/**
 * What a repeat is called: "Monthly on the 1st", "3 days after done", with ", until Dec 1" when it
 * ends. A rule the editor does not offer is still said in words.
 */
export function repeatName(repeat: Repeat, today: string): string {
  if (repeat.kind === 'after') {
    const [one, many] = UNIT_NAMES[repeat.unit]
    return `${repeat.every} ${repeat.every === 1 ? one : many} after done`
  }
  const read = readTaskRule(repeat.rule)
  if (typeof read === 'string') return 'Repeats'
  const tail = read.until ? `, until ${shortDay(read.until, today)}` : ''
  const every = read.interval
  const unitName = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[read.freq]
  const days = read.byDay.map((d) => WEEKDAY_NAMES[d]!)
  let said: string | null = null
  if (read.freq === 'DAILY' && every === 1) said = 'Daily'
  else if (read.freq === 'WEEKLY' && days.length === 1 && every <= 2)
    said = every === 1 ? `Weekly on ${days[0]}` : `Every other ${days[0]}`
  else if (read.freq === 'WEEKLY' && days.length > 1 && every === 1)
    said = `Weekly on ${days.map((d) => d.slice(0, 3)).join(', ')}`
  else if (read.freq === 'MONTHLY' && every === 1 && read.byMonthDay !== null)
    said =
      read.byMonthDay === -1
        ? 'Monthly on the last day'
        : `Monthly on the ${ordinal(read.byMonthDay)}`
  else if (
    read.freq === 'YEARLY' &&
    every === 1 &&
    read.byMonth !== null &&
    read.byMonthDay !== null &&
    read.byMonthDay > 0
  )
    said = `Yearly on ${MONTH_NAMES[read.byMonth - 1]} ${read.byMonthDay}`
  said ??= every > 1 ? `Every ${every} ${unitName}s` : `Every ${unitName}`
  return `${said}${tail}`
}

/** The day the next one would be planned for, finished today, by an after-done repeat. */
export function afterDoneFrom(today: string, every: number, unit: 'day' | 'week' | 'month') {
  if (unit === 'month') return addMonths(today, every)
  return addDays(today, unit === 'week' ? every * 7 : every)
}

/**
 * The day a task's rule counts from, and which of its dates that is: the plan, else the deadline's
 * day where the person is. Null when it has neither, and so cannot repeat.
 */
export function repeatBase(
  task: { scheduledOn: string | null; dueAt: string | null },
  timeZone: string,
): { day: string; from: 'plan' | 'due' } | null {
  if (task.scheduledOn) return { day: task.scheduledOn, from: 'plan' }
  if (task.dueAt) return { day: ymd(new Date(task.dueAt), timeZone), from: 'due' }
  return null
}
