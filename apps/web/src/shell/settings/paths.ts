import type { SETTINGS_ICON } from '../../platform/ui/icons'

export type SectionId = keyof typeof SETTINGS_ICON

/** The sections, in their fixed order; each has its own address under /settings. */
export const SECTIONS: readonly { id: SectionId; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'account', label: 'Account' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'data', label: 'Data' },
  { id: 'deleted', label: 'Recently deleted' },
]

export const SETTINGS_PATH = '/settings'

/** A section's own address. */
export const settingsPath = (id: SectionId) => `${SETTINGS_PATH}/${id}`
