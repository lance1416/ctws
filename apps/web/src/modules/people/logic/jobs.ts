import type { OrganisationId, PersonResponse, RoleId } from '@ctws/contracts'
import { MONTHS } from '../../../platform/time/dates'

/** Someone's job, now or before. */
export type Job = {
  id: RoleId
  organisationId: OrganisationId
  organisationName: string
  title: string | null
  from: string | null
  to: string | null
  /** Its organisation was only named: it is made, with this id, before the job is saved. */
  isNew?: true
}

export const jobsOf = (person: PersonResponse): Job[] =>
  person.roles.map(({ id, organisationId, organisationName, title, from, to }) => ({
    id,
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
