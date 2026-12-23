import { useAccountToday } from '../../../shell/auth'
import { noteTitle } from '../logic/title'

/** `noteTitle` with today as the account counts it. */
export function useNoteTitle(): (note: Parameters<typeof noteTitle>[0]) => string {
  const today = useAccountToday()
  return (note) => noteTitle(note, today)
}
