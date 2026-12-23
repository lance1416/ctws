import { useAccountToday } from '../../../shell/auth'
import { noteTitle } from '../logic/title'

/** `noteTitle`, as of the account's today. */
export function useNoteTitle(): (note: Parameters<typeof noteTitle>[0]) => string {
  const today = useAccountToday()
  return (note) => noteTitle(note, today)
}
