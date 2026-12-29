import type { MeetingOccurrence, UpdateSeriesBody } from '@ctws/contracts'
import { ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { Field } from '../../../platform/ui/Field'
import { area, boxed, field, label } from '../../../platform/ui/formStyles'
import { AlertIcon } from '../../../platform/ui/icons'
import { useReportUnsaved } from '../../../platform/ui/unsavedGuard'
import { keepDraft, keptDraft } from '../../../platform/ui/drafts'
import { useEffect, useRef, type ReactNode } from 'react'
import { FormBar, saveOnChord } from '../../../shell/detail'
import { ProjectPicker } from '../../../shell/projects'
import { NOT_AN_ADDRESS, typedUrl } from '../../../shell/resources'
import { useTimeZone } from '../../../shell/auth'
import { meetingValues, seriesPatch, useMeetingForm } from '../hooks/useMeetingForm'
import { ONE_HAS_ITS_OWN } from './ScopeAsk'
import {
  AttendeesPicker,
  EndsPicker,
  LengthPicker,
  RepeatPicker,
  ZonePicker,
} from './MeetingControls'
import { DayField } from '../../../shell/dates'

/** The meeting form, with one Save; cancelling the meeting is at the foot of the pane. */
export function MeetingForm({
  meeting,
  busy,
  onCancel,
  onSave,
  onUnsaved,
  draft,
  oneOnly = false,
}: {
  meeting: MeetingOccurrence
  busy: boolean
  onCancel: () => void
  onSave: (patch: UpdateSeriesBody) => void
  /** Whether anything differs from what the form opened on, for the pane's leave guard. */
  onUnsaved?: (unsaved: boolean) => void
  /** Where what Esc closed it on is kept, in a pane; its owner forgets it. */
  draft?: string
  /** For only this meeting of a series: the form holds what one can have of its own. */
  oneOnly?: boolean
}) {
  const today = ymd(useNow(), useTimeZone())
  const { form, values, ready } = useMeetingForm(meetingValues(meeting))
  const dirty = { shouldDirty: true }
  // The two boxes are the halves of one start.
  const [startDay = '', startClock = ''] = values.startsLocal.split('T')
  const setStart = (nextDay: string, nextClock: string) =>
    form.setValue('startsLocal', `${nextDay}T${nextClock}`, dirty)
  useReportUnsaved(form.formState.isDirty && !busy, onUnsaved)
  // An emptied field takes the link away; other words have to be an address.
  const badLink = !!values.joinUrl?.trim() && !typedUrl(values.joinUrl)
  // Back over what it opened on, as changes, so they still read as unsaved.
  const restored = useRef(false)
  useEffect(() => {
    if (!draft) return
    if (!restored.current) {
      restored.current = true
      const kept = keptDraft<typeof values>(draft)
      for (const key of Object.keys(kept ?? {}) as (keyof typeof values)[])
        if (JSON.stringify(kept![key]) !== JSON.stringify(values[key]))
          form.setValue(key, kept![key] as never, dirty)
      return
    }
    keepDraft(draft, form.formState.isDirty ? values : null)
  })

  return (
    <form
      aria-label="Edit meeting"
      onSubmit={form.handleSubmit((v) => {
        if (!busy && !badLink) onSave(seriesPatch(v, meeting))
      })}
      onKeyDown={saveOnChord}
      className="flex flex-col gap-4"
    >
      {oneOnly ? (
        <p className="text-ui text-muted">{ONE_HAS_ITS_OWN}</p>
      ) : (
        <div>
          <label htmlFor="m-title" className={label}>
            Title
          </label>
          <input
            id="m-title"
            autoFocus
            {...form.register('title')}
            className={`${field} mt-1.5 text-subject`}
          />
        </div>
      )}

      <div className="@container">
        <div className="grid grid-cols-1 items-start gap-x-6 gap-y-4 @xl:grid-cols-2 @2xl:grid-cols-3">
          <div className="col-span-full">
            <Field label="Start">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {/* The shared date picker and a time, as the new meeting has. */}
                <DayField
                  label="Date"
                  value={startDay || null}
                  today={today}
                  clearable={false}
                  onChange={(next) => next && setStart(next, startClock)}
                  className="w-40"
                />
                <input
                  type="time"
                  aria-label="Start time"
                  value={startClock}
                  onChange={(e) => setStart(startDay, e.target.value)}
                  className={`${boxed} h-8 w-28 py-0 text-ui tabular-nums`}
                />
                {!oneOnly && (
                  <Boxed>
                    <ZonePicker
                      value={values.timeZone}
                      onPick={(zone) => form.setValue('timeZone', zone, dirty)}
                    />
                  </Boxed>
                )}
              </div>
            </Field>
          </div>
          <Field label="Length">
            <Boxed>
              <LengthPicker
                value={values.durationMinutes}
                onPick={(minutes) => form.setValue('durationMinutes', minutes, dirty)}
              />
            </Boxed>
          </Field>
          {!oneOnly && (
            <>
              <Field label="Repeats">
                <Boxed>
                  <RepeatPicker
                    startsLocal={values.startsLocal}
                    today={today}
                    value={values.rule}
                    stored
                    onPick={(rule) => form.setValue('rule', rule, dirty)}
                  />
                </Boxed>
              </Field>
              {values.rule !== null && (
                <Field label="Ends">
                  <span className="flex items-center gap-2">
                    <EndsPicker
                      label="Ends"
                      until={values.until}
                      min={meeting.startsLocal.slice(0, 10)}
                      onChange={(day) => form.setValue('until', day, dirty)}
                      className={`${boxed} text-ui`}
                    />
                  </span>
                </Field>
              )}
              <Field label="Projects">
                <Boxed>
                  <ProjectPicker
                    value={values.projectId}
                    onPick={(id) => form.setValue('projectId', id, dirty)}
                    none="No project"
                  />
                </Boxed>
              </Field>
            </>
          )}
        </div>
      </div>

      {!oneOnly && (
        <>
          <div>
            <label htmlFor="m-place" className={label}>
              Location
            </label>
            <input
              id="m-place"
              {...form.register('location')}
              placeholder="A room, an address, or a link"
              className={`${field} mt-1.5 text-ui`}
            />
          </div>

          {values.joinUrl !== null && (
            <div>
              <label htmlFor="m-join" className={label}>
                Join link
              </label>
              <input
                id="m-join"
                {...form.register('joinUrl')}
                inputMode="url"
                aria-invalid={badLink || undefined}
                aria-describedby={badLink ? 'm-join-why' : undefined}
                className={`${field} mt-1.5 text-ui`}
              />
              {badLink && (
                <p
                  id="m-join-why"
                  role="alert"
                  className="mt-1.5 flex items-start gap-1.5 text-meta text-stop-t"
                >
                  <AlertIcon size={12} aria-hidden="true" className="mt-[0.2em] shrink-0" />
                  <span>{NOT_AN_ADDRESS}</span>
                </p>
              )}
            </div>
          )}

          <Field label="Attendees">
            <div data-attendees>
              <AttendeesPicker
                value={values.attendeeIds}
                onChange={(ids) => form.setValue('attendeeIds', ids, dirty)}
              />
            </div>
          </Field>

          <div>
            <label htmlFor="m-note" className={label}>
              Notes
            </label>
            <textarea
              id="m-note"
              {...form.register('note')}
              rows={4}
              className={`${area} mt-1.5 max-w-reading`}
            />
          </div>
        </>
      )}

      <FormBar busy={busy} disabled={!ready || badLink} onCancel={onCancel} title="Edit meeting" />
    </form>
  )
}

/** What a meeting's form in a pane keeps when Esc closes it: that one's of a series, its day in it. */
export const meetingDraft = (meeting: MeetingOccurrence) =>
  `meeting:edit:${meeting.meetingId}@${meeting.recurrenceId}`

/** A dropdown framed as a field, as the reading form's are. */
const Boxed = ({ children }: { children: ReactNode }) => (
  <div className={`${boxed} flex min-w-0 items-center px-2`}>{children}</div>
)
