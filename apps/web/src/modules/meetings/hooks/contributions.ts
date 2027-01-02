import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { meetingCalendarQuery, meetingTotalQuery } from '../api'

/** Whether the workspace has a meeting; undefined while that is not known. */
export function useAnyMeeting(): boolean | undefined {
  const total = useQuery(meetingTotalQuery()).data
  return total === undefined ? undefined : total > 0
}

export function useMeetingEntries(range: { from: string; to: string }) {
  // The month stepped away from stays drawn until the next one is in.
  const result = useQuery({ ...meetingCalendarQuery(range), placeholderData: keepPreviousData })
  return {
    entries: result.data ?? [],
    isError: isUnread(result),
    isPending: result.isPending || result.isPlaceholderData,
    retry: () => void result.refetch(),
  }
}
