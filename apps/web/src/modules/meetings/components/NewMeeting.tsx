import {
  idFrom,
  personId,
  projectId as projectIdOf,
  type ObjectType,
  type ProjectId,
} from '@ctws/contracts'
import { useNavigate } from 'react-router-dom'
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
  connects,
  onMade,
}: {
  projectId: ProjectId | null
  about: { type: ObjectType; id: string } | null
  onClose: () => void
  opens: boolean
  day: string | null
  name: string | null
  connects: boolean
  onMade: (id: string) => void
}) {
  const navigate = useNavigate()
  return (
    <NewMeetingDialog
      projectId={projectId ?? (about?.type === 'project' ? idFrom(projectIdOf, about.id) : null)}
      // Made from a person's page, they are in it.
      attendeeIds={about?.type === 'person' ? [idFrom(personId, about.id)] : []}
      day={day}
      name={name}
      stays={connects}
      onClose={onClose}
      onMade={onMade}
      onSaved={(made) => {
        onClose()
        if (opens)
          navigate(
            `/${MEETINGS_ID}/${made.meetingId}?${new URLSearchParams({ at: made.recurrenceId })}`,
          )
      }}
    />
  )
}
