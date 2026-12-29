import type { MeetingOccurrence } from '@ctws/contracts'
import { ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { Field } from '../../../platform/ui/Field'
import { area, boxed, field, label } from '../../../platform/ui/formStyles'
import { AlertIcon } from '../../../platform/ui/icons'
import { useRef, type ReactNode } from 'react'
import { FormNotices } from '../../../platform/forms/FormNotices'
import { useWrongFields } from '../../../platform/forms/useWrongFields'
import { WrongFields } from '../../../platform/forms/WrongFields'
import { FormBar, saveOnChord } from '../../../shell/detail'
import { ProjectPicker } from '../../../shell/projects'
import { NOT_AN_ADDRESS, typedUrl } from '../../../shell/resources'
import { useTimeZone } from '../../../shell/auth'
import type { MeetingEdit } from './useMeetingEdit'
import { FIELD_ID } from './useMeetingSpec'
import {
  AttendeesPicker,
  EndsPicker,
  endsEarly,
  LengthPicker,
  RepeatPicker,
  ZonePicker,
} from './MeetingControls'
import { DayField, TimeField } from '../../../shell/dates'

/** Why one meeting of a series shows only when and how long. */
const ONE_HAS_ITS_OWN = 'One meeting can have its own day, time and length only.'

/** The meeting form, with one Save; deleting the meeting is at the foot of its page. */
export function MeetingForm({
  meeting,
  edit,
  onCancel,
}: {
  meeting: MeetingOccurrence
  edit: MeetingEdit
  onCancel: () => void
}) {
  const today = ymd(useNow(), useTimeZone())
  const { form, values, ready, saving, oneOnly } = edit
  const dirty = { shouldDirty: true }
  // The two boxes are the halves of one start.
  const [startDay = '', startClock = ''] = values.startsLocal.split('T')
  const setStart = (nextDay: string, nextClock: string) =>
    form.setValue('startsLocal', `${nextDay}T${nextClock}`, dirty)
  // An emptied field takes the link away; other words have to be an address.
  const badLink = !!values.joinUrl?.trim() && !typedUrl(values.joinUrl)

  const firstDay = meeting.startsLocal.slice(0, 10)
  // Beside what greys Save, a last day too early, or a day or time that could not be read.
  const formBox = useRef<HTMLFormElement>(null)
  const { said, refuse } = useWrongFields(
    formBox,
    values.rule && endsEarly(values.until, firstDay) ? [{ label: 'Ends', at: 'm-until' }] : [],
  )

  return (
    <form
      ref={formBox}
      aria-label="Edit meeting"
      onSubmit={form.handleSubmit(() => {
        if (!saving.busy && !badLink && !refuse()) saving.send()
      })}
      onKeyDown={saveOnChord}
      className="flex flex-col gap-4"
    >
      <FormNotices form={saving} />
      <WrongFields fields={said} not="saved" />
      {oneOnly ? (
        <p className="text-ui text-muted">{ONE_HAS_ITS_OWN}</p>
      ) : (
        <div>
          <label htmlFor={FIELD_ID.title} className={label}>
            Title
          </label>
          <input
            id={FIELD_ID.title}
            autoFocus
            {...form.register('title')}
            className={`${field} mt-1.5 text-subject`}
          />
        </div>
      )}

      <div className="@container">
        <div className="grid grid-cols-1 items-start gap-x-6 gap-y-4 @xl:grid-cols-2 @2xl:grid-cols-3">
          <div className="col-span-full">
            <Field label="Start" id={FIELD_ID.start}>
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
                <TimeField
                  label="Start time"
                  value={startClock}
                  onChange={(time) => setStart(startDay, time)}
                  className={`${boxed} h-8 w-28 py-0 text-ui`}
                />
                {!oneOnly && (
                  <Boxed id={FIELD_ID.zone}>
                    <ZonePicker
                      value={values.timeZone}
                      onPick={(zone) => form.setValue('timeZone', zone, dirty)}
                    />
                  </Boxed>
                )}
              </div>
            </Field>
          </div>
          <Field label="Length" id={FIELD_ID.length}>
            <Boxed>
              <LengthPicker
                value={values.durationMinutes}
                onPick={(minutes) => form.setValue('durationMinutes', minutes, dirty)}
              />
            </Boxed>
          </Field>
          {!oneOnly && (
            <>
              <Field label="Repeats" id={FIELD_ID.repeats}>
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
                  <EndsPicker
                    id="m-until"
                    until={values.until}
                    start={firstDay}
                    onChange={(day) => form.setValue('until', day, dirty)}
                  />
                </Field>
              )}
              <Field label="Projects" id={FIELD_ID.project}>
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
            <label htmlFor={FIELD_ID.place} className={label}>
              Location
            </label>
            <input
              id={FIELD_ID.place}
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

          <Field label="Attendees" id={FIELD_ID.attendees}>
            <div data-attendees>
              <AttendeesPicker
                value={values.attendeeIds}
                onChange={(ids) => form.setValue('attendeeIds', ids, dirty)}
              />
            </div>
          </Field>

          <div>
            <label htmlFor={FIELD_ID.note} className={label}>
              Description
            </label>
            <textarea
              id={FIELD_ID.note}
              {...form.register('note')}
              rows={4}
              className={`${area} mt-1.5 max-w-reading`}
            />
          </div>
        </>
      )}

      <FormBar
        busy={saving.busy}
        disabled={!ready || badLink}
        onCancel={onCancel}
        title="Edit meeting"
      />
    </form>
  )
}

/** A dropdown framed as a field, as the reading form's are. */
const Boxed = ({ id, children }: { id?: string; children: ReactNode }) => (
  <div id={id} className={`${boxed} flex min-w-0 items-center px-2`}>
    {children}
  </div>
)
