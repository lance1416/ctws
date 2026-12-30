import { idFrom, meetingId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { BlockFailed } from '../../../platform/ui/Block'
import { useAccountToday } from '../../../shell/auth'
import { occurrenceQuery, seriesQuery } from '../api'
import { MeetingPage } from '../pages/MeetingPage'

/** A meeting in the inspector: its page, in one column. */
export function MeetingNarrow({ id, at }: { id: string; at?: string | undefined }) {
  const today = useAccountToday()
  // The occurrence clicked, when one was; else the series' next, or its latest.
  const one = useQuery({ ...occurrenceQuery(idFrom(meetingId, id), at ?? ''), enabled: !!at })
  const next = useQuery({ ...seriesQuery(idFrom(meetingId, id), today), enabled: !at })
  const found = at ? one : next
  const m = found.data
  if (m) return <MeetingPage key={`${m.meetingId}@${m.recurrenceId}`} meeting={m} />
  if (found.isSuccess)
    return <p className="p-4 text-ui text-muted">This meeting is not here any more.</p>
  return found.isError ? <BlockFailed what="meeting" onRetry={() => void found.refetch()} /> : null
}
