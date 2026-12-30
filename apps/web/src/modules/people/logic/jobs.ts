import type { OrganisationId, PersonResponse } from '@ctws/contracts'
import { sameJson } from '../../../platform/forms/kept'
import { MONTHS } from '../../../platform/time/dates'

/** Someone's job, now or before. */
export type Job = {
  organisationId: OrganisationId
  organisationName: string
  title: string | null
  from: string | null
  to: string | null
  /** Its organisation was only named: it is made, with this id, before the job is saved. */
  isNew?: true
}

export const jobsOf = (person: PersonResponse): Job[] =>
  person.roles.map(({ organisationId, organisationName, title, from, to }) => ({
    organisationId,
    organisationName,
    title,
    from,
    to,
  }))

/** "Mar 2026", from `YYYY-MM`. */
const monthYear = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

/** "Since Feb 2024", "Feb 2019 to Mar 2020", "To Mar 2020"; null when no month is known. */
export function heldWords({ from, to }: Pick<Job, 'from' | 'to'>): string | null {
  if (to) return from ? `${monthYear(from)} to ${monthYear(to)}` : `To ${monthYear(to)}`
  return from ? `Since ${monthYear(from)}` : null
}

/** Which of a list one change is of: the first that differs, or one more than there were. */
export function changedAt<T>(was: readonly T[], now: readonly T[]): number {
  const n = Math.max(was.length, now.length)
  for (let i = 0; i < n; i++) if (!sameJson(was[i] ?? null, now[i] ?? null)) return i
  return -1
}

/** The list with one of them replaced, or, with null, taken out; past its end, one more. */
export const withAt = <T>(list: readonly T[], at: number, next: T | null): T[] =>
  next === null
    ? list.filter((_, i) => i !== at)
    : at < list.length
      ? list.map((x, i) => (i === at ? next : x))
      : [...list, next]

/** "Job added", "Job changed" or "Job removed", from how many there are. */
export const listSaid = (what: string) => (was: readonly unknown[], now: readonly unknown[]) =>
  `${what} ${now.length > was.length ? 'added' : now.length < was.length ? 'removed' : 'changed'}`
