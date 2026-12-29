import type { MeetingOccurrence } from '@ctws/contracts'
import { ItemPane, useItemPane } from '../../../shell/detail'
import { CancelMeeting } from './CancelMeeting'
import { MeetingForm, meetingDraft } from './MeetingForm'
import { forgetDraft } from '../../../platform/ui/drafts'
import { MeetingRead } from './MeetingRead'
import { ScopeAsk } from './ScopeAsk'
import { useScopedEdit } from './useScopedEdit'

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
  const draft = meetingDraft(meeting)
  const edit = useScopedEdit(meeting, {
    moved: (occurrence) => {
      forgetDraft(draft)
      onMoved(occurrence)
    },
    saved: () => {
      forgetDraft(draft)
      pane.setEditing(false)
    },
  })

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
      {edit.failed && (
        <p role="alert" className="text-ui text-stop-t">
          {edit.failed}
        </p>
      )}

      {pane.editing ? (
        <MeetingForm
          meeting={meeting}
          busy={edit.busy}
          // Cancel lets what was typed go, asking first; Esc closes the pane and keeps it.
          onCancel={() =>
            pane.guard.leave(() => {
              forgetDraft(draft)
              edit.reset()
              pane.setEditing(false)
            })
          }
          onSave={edit.submit}
          onUnsaved={pane.onUnsaved}
          draft={draft}
        />
      ) : (
        <MeetingRead meeting={meeting} onEdit={() => pane.setEditing(true)} />
      )}
    </ItemPane>
  )
}
