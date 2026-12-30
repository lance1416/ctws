import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../platform/http/gone'
import { reminderEntriesQuery } from './api'

/** Reminders on the calendar, on the days they come up on. */
export function useReminderEntries(range: { from: string; to: string }) {
  const read = useQuery(reminderEntriesQuery(range))
  return {
    entries: read.data ?? [],
    isError: isUnread(read),
    isPending: read.isPending,
    retry: () => void read.refetch(),
  }
}
