/**
 * Date arithmetic in the runner's local days. The browser registers its user with its own zone, so
 * the account's days and the runner's are the same. A spec whose answer turns on the day itself (a
 * weekday, a year, an hour) is a `*.pinned.spec.ts` instead, and takes its days from `pinned.ts`.
 */

/** The month names the app prints, so a spec can build the string the page will show. */
export const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

export const DAY = 86_400_000

/** A deadline `days` ago, as an instant. */
export const dueAgo = (days: number): string => new Date(Date.now() - days * DAY).toISOString()

/** A local calendar day, `YYYY-MM-DD`. */
export const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** `n` days from today, as a calendar day. Negative is the past. */
export function dayOffset(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return ymd(d)
}

/** `Oct 2`, or `Jan 2, 2027` for a day outside this year: a day as the app writes it. */
export function shortDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return `${MONTHS[m - 1]} ${d}${y === new Date().getFullYear() ? '' : `, ${y}`}`
}

/** The Monday the app's "Plan for next week" means: the next one, never today. */
export function nextMondayYmd(): string {
  const d = new Date()
  d.setDate(d.getDate() + (d.getDay() === 0 ? 1 : 8 - d.getDay()))
  return ymd(d)
}

/** The first `weekday` (0 is Sunday) at least `from` days after today, as a calendar day. */
export function weekdayFrom(weekday: number, from: number): string {
  const d = new Date()
  d.setDate(d.getDate() + from)
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7))
  return ymd(d)
}

/** `n` days after `day` (negative is before). Noon UTC, so no offset can push it across a boundary. */
export function addDaysYmd(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** The calendar day after `day`. */
export const dayAfter = (day: string): string => addDaysYmd(day, 1)
