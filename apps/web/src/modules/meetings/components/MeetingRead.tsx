import { ruleEndDay, type MeetingOccurrence } from '@ctws/contracts'
import { shortDay, ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { LINK } from '../../../platform/ui/buttonStyles'
import { Button } from '../../../platform/ui/Button'
import { Field } from '../../../platform/ui/Field'
import { CHIP } from '../../../platform/ui/formStyles'
import { ProjectChip } from '../../../shell/projects'
import { useTimeZone } from '../../../shell/auth'
import { repeatLabel, withUntil } from '../api'
import { joinLink, meetingLink } from '../logic/meetingPlace'
import { cityAndZone } from '../logic/timeZones'
import { lengthLabel } from './MeetingControls'

export function MeetingRead({
  meeting,
  onEdit,
}: {
  meeting: MeetingOccurrence
  onEdit: () => void
}) {
  /** The account's own zone: what the clock beside the meeting's own is in. */
  const accountZone = useTimeZone()
  const elsewhere = meeting.timeZone !== accountZone
  // Where Join goes, and the words of the location when they say something else.
  const link = joinLink(meeting.joinUrl, meeting.location)
  const place =
    meeting.location && (!link || meetingLink(meeting.location) !== link) ? meeting.location : null
  const bare = meeting.rrule ? withUntil(meeting.rrule, null) : null
  const until = ruleEndDay(meeting.rrule)
  // The meeting's own wall clock in the app's date wording (`Oct 19, 18:00`), not the wire format.
  const today = ymd(useNow(), accountZone)
  const when = `${shortDay(meeting.startsLocal.slice(0, 10), today)}, ${meeting.startsLocal.slice(11, 16)}`

  return (
    <>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 data-detail-title className="truncate text-subject text-ink">
            {meeting.title}
          </h2>
          {/* When and where its clock is, each in its own place (no "·"). */}
          <p className="flex min-w-0 gap-3 text-ui text-muted tabular-nums">
            <span className="shrink-0">{when}</span>
            <span className="truncate">
              {cityAndZone(new Date(meeting.startsAt), meeting.timeZone)}
            </span>
          </p>
        </div>
        <Button look="secondary" onClick={onEdit}>
          Edit
        </Button>
      </div>

      <div className="@container">
        <div className="grid items-start gap-x-6 gap-y-4 @xl:grid-cols-2 @2xl:grid-cols-3">
          {elsewhere && (
            <Field label="Your time">
              {/* Not editable: the time was agreed in the meeting's zone; this is a conversion. */}
              <span data-local-clock className="text-ui tabular-nums text-muted">
                {new Intl.DateTimeFormat('en-US', {
                  timeZone: accountZone,
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                }).format(new Date(meeting.startsAt))}
              </span>
            </Field>
          )}
          <Field label="Length">
            <span className="text-ui text-ink">{lengthLabel(meeting.durationMinutes)}</span>
          </Field>
          <Field label="Repeats">
            <span className="text-ui text-ink">
              {bare ? repeatLabel(bare, meeting.startsLocal, today) : 'Once'}
            </span>
          </Field>
          {bare && (
            <Field label="Ends">
              <span className="text-ui tabular-nums text-ink">
                {until ? shortDay(until, today) : 'Never'}
              </span>
            </Field>
          )}
          <Field label="Projects">
            {meeting.projectId && meeting.projectName ? (
              <span className="flex">
                <span className={CHIP}>
                  <ProjectChip projectId={meeting.projectId} />
                  <span className="truncate">{meeting.projectName}</span>
                </span>
              </span>
            ) : (
              <span className="text-ui text-muted">Not on any project</span>
            )}
          </Field>
        </div>
      </div>

      <Field label="Location">
        <span className="flex min-w-0 flex-col gap-1">
          {place && <span className="truncate text-ui text-ink">{place}</span>}
          {link && (
            <a href={link} target="_blank" rel="noreferrer" className={`truncate text-ui ${LINK}`}>
              {link.replace(/^https?:\/\//i, '')}
            </a>
          )}
          {!place && !link && <span className="text-ui text-muted">Not set</span>}
        </span>
      </Field>

      <Field label="Attendees">
        <div data-attendees className="flex flex-wrap gap-1.5">
          {meeting.attendees.length === 0 ? (
            <span className="text-ui text-muted">Nobody yet</span>
          ) : (
            meeting.attendees.map((p) => (
              <span key={p.id} className={CHIP}>
                {p.name}
              </span>
            ))
          )}
        </div>
      </Field>

      <Field label="Description">
        {meeting.note ? (
          <p className="max-w-reading text-ui whitespace-pre-wrap text-ink">{meeting.note}</p>
        ) : (
          <p className="text-ui text-muted">None yet</p>
        )}
      </Field>
    </>
  )
}
