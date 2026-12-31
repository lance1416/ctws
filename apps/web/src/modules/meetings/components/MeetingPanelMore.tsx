import { idFrom, meetingId, type MeetingOccurrence } from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { weekdayDay } from '../../../platform/time/dates'
import { useUndo } from '../../../platform/ui/undo'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useCloseInspector } from '../../../shell/inspector'
import { meetingKeys, occurrenceQuery, restoreOccurrence, seriesQuery } from '../api'
import { dayOf } from '../logic/dayOf'
import { MeetingMore } from './MeetingMore'

/** The "…" of a meeting in the inspector, for the occurrence its narrow page shows. */
export function MeetingPanelMore({
  id,
  at,
  className,
}: {
  id: string
  at?: string | undefined
  className?: string | undefined
}) {
  const today = useAccountToday()
  const zone = useTimeZone()
  const one = useQuery({ ...occurrenceQuery(idFrom(meetingId, id), at ?? ''), enabled: !!at })
  const next = useQuery({ ...seriesQuery(idFrom(meetingId, id), today), enabled: !at })
  const m = (at ? one : next).data
  const close = useCloseInspector()
  const { offer } = useUndo()
  const restore = useMutation({
    mutationFn: (o: MeetingOccurrence) => restoreOccurrence(o.meetingId, o.recurrenceId),
    meta: { changes: ['meeting'], awaits: [meetingKeys.all] },
  })
  if (!m) return null
  return (
    <MeetingMore
      // Once this one is cancelled, the next has its own: what is said and undone is of this one.
      key={`${m.meetingId}@${m.recurrenceId}`}
      meeting={m}
      className={className}
      onGone={(scope) => {
        close()
        if (scope === 'one')
          offer({
            said: `Cancelled ${weekdayDay(dayOf(m, zone), today)}.`,
            undo: () => restore.mutateAsync(m),
          })
      }}
    />
  )
}
