import type { Team } from '@ctws/contracts'
import { expect, it } from 'vitest'
import { sectionsOf } from './paths'

const team = { id: 'a', name: 'Marsh Lane', color: 'teal', role: 'member' } as unknown as Team
const labels = (teams: Team[], teamsOffered: boolean) =>
  sectionsOf({ teams, teamsOffered }).map((s) => s.label)

it('has no Teams for an account that is in none and cannot make one', () => {
  expect(labels([], false)).toEqual([
    'Profile',
    'Account',
    'Preferences',
    'Shortcuts',
    'Data',
    'Recently deleted',
  ])
})

it('has Teams after Account for a member, and for who can make the first one', () => {
  const withTeams = [
    'Profile',
    'Account',
    'Teams',
    'Preferences',
    'Shortcuts',
    'Data',
    'Recently deleted',
  ]
  expect(labels([team], false)).toEqual(withTeams)
  expect(labels([], true)).toEqual(withTeams)
})
