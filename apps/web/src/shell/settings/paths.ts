import type { MeResponse } from '@ctws/contracts'
import { space } from '../../platform/http/space'
import type { SETTINGS_ICON } from '../../platform/ui/icons'

export type SectionId = keyof typeof SETTINGS_ICON

/** The sections, in their fixed order; each has its own address under /settings. */
export const SECTIONS: readonly { id: SectionId; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'account', label: 'Account' },
  { id: 'teams', label: 'Teams' },
  { id: 'sign-ins', label: 'Sign-ins' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'data', label: 'Data' },
  { id: 'deleted', label: 'Recently deleted' },
]

/**
 * The sections this account has: Teams is for who is in one, or can make the first. Sign-ins is for
 * the admin, who alone is offered to make a team.
 */
export function sectionsOf(
  me: Pick<MeResponse, 'teams' | 'teamsOffered'> | null | undefined,
): typeof SECTIONS {
  const isOffered = me?.teamsOffered ?? false
  const hasTeams = isOffered || (me?.teams.length ?? 0) > 0
  return SECTIONS.filter(
    ({ id }) => (id !== 'teams' || hasTeams) && (id !== 'sign-ins' || isOffered),
  )
}

export const SETTINGS_PATH = '/settings'

/** A section's own address. */
export const settingsPath = (id: SectionId) => `${SETTINGS_PATH}/${id}`

/**
 * The sections that a team's page leaves for the private address. Teams: a page in a team that is
 * deleted from it could say nothing more, nor bring it back. Data: the move to the new layout was
 * of the private workspace alone.
 */
export const isPrivateSection = (id: SectionId) => id === 'teams' || id === 'data'

/** Where a link to a section goes. Whole, the address is another page load for the router. */
export const sectionLink = (id: SectionId) =>
  isPrivateSection(id) && space.team
    ? new URL(settingsPath(id), window.location.origin).href
    : settingsPath(id)
