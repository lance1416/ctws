import { idFrom, OBJECT_TYPES, personId, type ObjectType, type ProjectId } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useUndo } from '../../../platform/ui/undo'
import { connect, connectionKeys } from '../../../shell/connections'
import { MEETINGS_ID } from '../logic/id'
import { NewMeetingDialog } from './NewMeetingDialog'

/**
 * `N M`, a block's `+`, the sidebar's: made from Meetings itself, its page opens once made; from
 * anywhere else that page stays.
 */
export function NewMeeting({
  projectId,
  about,
  onClose,
  opens,
  day,
  name,
}: {
  projectId: ProjectId | null
  about: { type: ObjectType; id: string; title: string } | null
  onClose: () => void
  opens: boolean
  day: string | null
  name: string | null
}) {
  const navigate = useNavigate()
  const say = useUndo()
  // Made from an organisation's page, it is connected to it, as a task made there is.
  const join = useMutation({
    mutationFn: (meeting: { type: 'meeting'; id: string }) =>
      connect({ from: { type: about!.type, id: about!.id }, to: meeting }),
    meta: { changes: OBJECT_TYPES, awaits: [connectionKeys.all], ownsError: true },
    onError: (_, meeting) =>
      say.failed(
        () => join.mutate(meeting),
        null,
        `The meeting is made. Couldn’t connect it to ${about?.title}`,
      ),
  })
  return (
    <NewMeetingDialog
      projectId={projectId}
      // Made from a person's page, they are in it.
      attendeeIds={about?.type === 'person' ? [idFrom(personId, about.id)] : []}
      day={day}
      name={name}
      onClose={onClose}
      onMade={(made) => {
        onClose()
        if (about?.type === 'organisation') join.mutate({ type: 'meeting', id: made.meetingId })
        if (opens)
          navigate(
            `/${MEETINGS_ID}/${made.meetingId}?${new URLSearchParams({ at: made.recurrenceId })}`,
          )
      }}
    />
  )
}
