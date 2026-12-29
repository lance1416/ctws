import type { MeetingOccurrence } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { useMutation, useQuery } from '@tanstack/react-query'
import { problemText } from '../../../platform/http/api'
import { DangerAction } from '../../../platform/ui/DangerZone'
import { useForgetRecent } from '../../../shell/search'
import { useNow } from '../../../platform/time/useNow'
import { useAccountToday } from '../../../shell/auth'
import { useLinksLost } from '../../../shell/links'
import { cancelMeeting, earlierQuery, meetingKeys, seriesNotesQuery } from '../api'
import { deleteQuestion } from '../logic/deleteQuestion'

/** Deletes a meeting, a repeating one whole: at the foot of its edit page. */
export function DeleteMeeting({
  meeting,
  onDeleted,
}: {
  meeting: MeetingOccurrence
  onDeleted: () => void
}) {
  const forget = useForgetRecent()
  const today = useAccountToday()
  const now = useNow()
  // What the whole series' deletion takes with it, for its question.
  const upToToday = useQuery({
    ...earlierQuery(meeting.meetingId, addDays(today, 1)),
    enabled: meeting.rrule !== null,
  })
  const notes = useQuery(seriesNotesQuery(meeting.meetingId))
  const held = (upToToday.data ?? []).filter((o) => new Date(o.startsAt) <= now).length
  const links = useLinksLost('meeting')
  const drop = useMutation({
    mutationFn: () => cancelMeeting(meeting.meetingId, 'all', meeting.recurrenceId),
    meta: { changes: ['meeting'], awaits: [meetingKeys.all], ownsError: true },
    onSuccess: () => {
      forget('meeting', meeting.meetingId)
      onDeleted()
    },
  })
  const remove = meeting.rrule ? 'Delete the whole series' : 'Delete this meeting'
  return (
    <>
      <DangerAction
        label={remove}
        confirmLabel={`Confirm: ${remove}`}
        message={
          links.lost === null
            ? null
            : deleteQuestion({
                title: meeting.title,
                repeats: meeting.rrule !== null,
                held,
                hasNotes: (notes.data ?? []).length > 0,
                links: links.lost,
              })
        }
        onAsk={() => links.ask(meeting.meetingId)}
        // A way out called "Cancel" would say the opposite of what it does here.
        confirm={remove}
        back="Keep it"
        busy={drop.isPending}
        onConfirm={() => drop.mutate()}
      />
      {drop.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(drop.error)}
        </p>
      )}
    </>
  )
}
