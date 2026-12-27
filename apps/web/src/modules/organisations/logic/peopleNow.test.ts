import type { OrganisationResponse, PersonId } from '@ctws/contracts'
import { expect, it } from 'vitest'
import { peopleNow } from './peopleNow'

const role = (person: string, title: string): OrganisationResponse['people']['now'][number] => ({
  personId: person as PersonId,
  name: person,
  initials: 'P',
  avatarId: null,
  title,
  from: null,
  to: null,
})

it('counts each person there now once, however many roles they have, and nobody who left', () => {
  const now = [role('sarah', 'Partner'), role('sarah', 'Trustee'), role('james', 'Associate')]
  expect(peopleNow({ people: { now, before: [role('lena', 'Clerk')] } })).toBe(2)
  expect(peopleNow({ people: { now: [], before: now } })).toBe(0)
})
