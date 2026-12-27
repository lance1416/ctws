import type { OrganisationResponse } from '@ctws/contracts'

/** How many people have a role there now: someone with two roles is one person. */
export const peopleNow = (o: Pick<OrganisationResponse, 'people'>): number =>
  new Set(o.people.now.map((p) => p.personId)).size
