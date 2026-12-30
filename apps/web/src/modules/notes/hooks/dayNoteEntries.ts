import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { dayNotesQuery } from '../api'

/** The days with a note of their own, for the calendar's mark. */
export function useDayNoteEntries(range: { from: string; to: string }) {
  // The month stepped away from stays drawn until the next one is in.
  const result = useQuery({ ...dayNotesQuery(range), placeholderData: keepPreviousData })
  return {
    entries: result.data ?? [],
    isError: isUnread(result),
    isPending: result.isPending || result.isPlaceholderData,
    retry: () => void result.refetch(),
  }
}
