import type { MeetingOccurrence } from '@ctws/contracts'
import { ItemPane, useItemPane } from '../../../shell/detail'
import { CancelMeeting } from './CancelMeeting'
import { MeetingForm } from './MeetingForm'
import { useReportUnsaved } from '../../../platform/ui/unsavedGuard'
import { MeetingRead } from './MeetingRead'
import { ScopeAsk } from './ScopeAsk'
import { useMeetingEdit } from './useMeetingEdit'
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

/** One occurrence in the detail pane; changing when it is asks which occurrences you mean. */
export function MeetingDetail({
  meeting,
  onClose,
  onMoved,
}: {
  meeting: MeetingOccurrence
  onClose: () => void
  /** A save moved it, and so may have renamed it: this is the occurrence the server now has. */
  onMoved: (occurrence: MeetingOccurrence) => void
}) {
  const pane = useItemPane(onClose)
  // Sent back to words that were not saved: the form is open on them.
  const { key, state } = useLocation()
  const { setEditing } = pane
  const wanted = (state as { editing?: unknown } | null)?.editing === true
  useEffect(() => {
    if (wanted) setEditing(true)
  }, [key, wanted, setEditing])

  return (
    <ItemPane
      pane={pane}
      label="Meetings"
      back="/meetings"
      note={meeting.overridden && <span className="text-meta text-muted">Edited</span>}
      recent={{
        type: 'meeting',
        id: meeting.meetingId,
        title: meeting.title,
        to: `/meetings/${meeting.meetingId}`,
        kind: 'Meeting',
      }}
      // People are left out: attendees are written on the meeting itself.
      linked={{
        of: { type: 'meeting', id: meeting.meetingId },
        types: ['task', 'reading', 'meeting', 'project'],
      }}
      danger={<CancelMeeting meeting={meeting} onCancelled={onClose} />}
    >
      {pane.editing ? (
        <PaneForm meeting={meeting} pane={pane} onMoved={onMoved} />
      ) : (
        <MeetingRead meeting={meeting} onEdit={() => pane.setEditing(true)} />
      )}
    </ItemPane>
  )
}

function PaneForm({
  meeting,
  pane,
  onMoved,
}: {
  meeting: MeetingOccurrence
  pane: ReturnType<typeof useItemPane>
  onMoved: (occurrence: MeetingOccurrence) => void
}) {
  const { pathname, search } = useLocation()
  const edit = useMeetingEdit(meeting, {
    back: { to: `${pathname}${search}`, state: { editing: true } },
    moved: onMoved,
    saved: () => pane.setEditing(false),
  })
  const { saving } = edit
  useReportUnsaved(saving.unsaved, pane.onUnsaved)
  useEffect(() => {
    pane.forget.current = saving.forget
  })
  return (
    <>
      {/* Above the form, beside the Save that raised it. */}
      {edit.asking && (
        <ScopeAsk
          what="This meeting repeats. Which occurrences does this change?"
          one={edit.oneAllowed}
          onPick={edit.pick}
          onCancel={edit.back}
          // The form under it has a Cancel of its own, which this must not be confused with.
          back="Keep editing"
        />
      )}
      <MeetingForm
        meeting={meeting}
        edit={edit}
        // Cancel lets what was typed go, asking first; Esc closes the pane and keeps it.
        onCancel={() =>
          pane.guard.leave(() => {
            saving.forget()
            pane.setEditing(false)
          })
        }
      />
    </>
  )
}
