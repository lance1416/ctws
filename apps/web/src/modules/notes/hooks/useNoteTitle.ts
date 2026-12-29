import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { noteTitle } from '../logic/title'

/** `noteTitle` with today as the account counts it. */
export function useNoteTitle(): (note: Parameters<typeof noteTitle>[0]) => string {
  const today = useAccountToday()
  const zone = useTimeZone()
  return (note) => noteTitle(note, today, zone)
}
