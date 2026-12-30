import { useQuery } from '@tanstack/react-query'
import { threadTotalsQuery } from '../api'

/** Things' count for communication: every thread, zero included. */
export function ThreadCount() {
  const totals = useQuery(threadTotalsQuery()).data
  if (!totals) return null
  return <span data-count>{totals.all.toLocaleString('en-US')}</span>
}

/** What a phone's More says beside Communication: "12 awaiting reply" when any wait, then the total. */
export function ThreadMoreCount() {
  const totals = useQuery(threadTotalsQuery()).data
  if (!totals) return null
  return (
    <span className="inline-flex items-center gap-2">
      {totals.counts.awaiting > 0 && (
        <span className="inline-flex h-6 items-center rounded-control bg-warn-bg px-2 text-meta font-medium text-warn-t">
          {totals.counts.awaiting} awaiting reply
        </span>
      )}
      <ThreadCount />
    </span>
  )
}
