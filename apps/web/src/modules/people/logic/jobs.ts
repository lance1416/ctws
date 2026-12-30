import type { OrganisationId, PersonResponse, RoleId } from '@ctws/contracts'
import { currentRole } from '@ctws/core'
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

/** The job a list names them by, then the others they have now, then those they had. */
export function inOrder<J extends { from: string | null; to: string | null }>(
  jobs: readonly J[],
): J[] {
  const main = currentRole(jobs)
  const at = (j: J) => (j === main ? 0 : j.to === null ? 1 : 2)
  return [...jobs].sort((a, b) => at(a) - at(b))
}

/** "Mar 2026", from `YYYY-MM`. */
const monthYear = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

/** "Since Feb 2024", "Feb 2019 to Mar 2020", "To Mar 2020"; null when no month is known. */
export function heldWords({ from, to }: Pick<Job, 'from' | 'to'>): string | null {
  if (to) return from ? `${monthYear(from)} to ${monthYear(to)}` : `To ${monthYear(to)}`
  return from ? `Since ${monthYear(from)}` : null
}
