import {
  idFrom,
  meetingId,
  type MeetingOccurrence,
  type ProjectId,
  type PersonId,
} from '@ctws/contracts'
import { useRef } from 'react'
import { createMeeting, meetingKeys, patchSeries, readMoved } from '../api'
import {
  createBody,
  newMeeting,
  seriesPatch,
  useMeetingForm,
  type MeetingForm as MeetingFormValues,
} from '../hooks/useMeetingForm'
import { ProjectPicker } from '../../../shell/projects'
import { useComposing } from '../../../platform/keyboard/composition'
import { space } from '../../../platform/http/space'
import { ymd } from '../../../platform/time/dates'
import { useTimeZone } from '../../../shell/auth'
import { boxed, field, label } from '../../../platform/ui/formStyles'
import { DialogFooter } from '../../../platform/ui/DialogFooter'
import { Modal } from '../../../platform/ui/Modal'
import { FormNotices } from '../../../platform/forms/FormNotices'
import { useWrongFields } from '../../../platform/forms/useWrongFields'
import { WrongFields } from '../../../platform/forms/WrongFields'
import { useFormSave, useOpenedForm } from '../../../platform/forms/useKeptForm'
import { useMeetingSpec } from './useMeetingSpec'
import { useNow } from '../../../platform/time/useNow'
import {
  AttendingPicker,
  EndsPicker,
  endsEarly,
  LengthPicker,
  RepeatPicker,
  ZonePicker,
} from './MeetingControls'
import { useMembers } from '../../../shell/teams'
import { MembersField } from './MembersBox'
import { DayField, TimeField } from '../../../shell/dates'

const TITLE_ID = 'meeting-title'
const START_ID = 'meeting-start'
const ATTENDING_ID = 'meeting-attending'

/**
 * A new meeting in one act: it needs a time, a zone and usually people, so unlike the rest of the
 * app it cannot be made from a line of text.
 */
export function NewMeetingDialog({
  projectId = null,
  attendeeIds = [],
  day: heldOn = null,
  name = null,
  onClose,
  onMade,
  onSaved,
}: {
  /** The project it is made in, when opened from one. */
  projectId?: ProjectId | null
  /** The day it is held, when opened from one on the calendar; else today. */
  day?: string | null
  /** Its title, typed already. */
  name?: string | null
  /** Who is in it from the start. */
  attendeeIds?: PersonId[]
  onClose: () => void
  /** As it is made, though the form is gone by then. */
  onMade?: (id: string) => void
  onSaved: (made: MeetingOccurrence) => void
}) {
  const accountZone = useTimeZone()
  const now = useNow()
  const today = ymd(now, accountZone)
  const titleField = useRef<HTMLInputElement>(null)
  const composing = useComposing()

  const spec = useMeetingSpec()
  // What was typed before Esc closed it, opened from the same place.
  const kept = useOpenedForm<MeetingFormValues>(
    `meeting:new:${projectId ?? ''}:${heldOn ?? ''}:${attendeeIds.join(',')}${name ? `:${name}` : ''}`,
    { ...newMeeting(heldOn, accountZone, now, projectId), attendeeIds },
    { spec, typed: name ? { title: name } : null },
  )
  const { form, values } = useMeetingForm(kept.values)
  const dirty = { shouldDirty: true }
  const title = form.register('title')
  const team = useMembers(Array.isArray(values.members) ? space.team : null).data
  /** Who has left since this was begun is not in its field, and is not asked for. */
  const stillIn = (members: typeof values.members) =>
    Array.isArray(members) && team ? members.filter((id) => team.some((m) => m.id === id)) : members
  const attending = stillIn(values.members)
  const isForNobody = Array.isArray(attending) && attending.length === 0
  // The dialog's two boxes are the halves of one start.
  const [day = '', clock = ''] = values.startsLocal.split('T')
  const setStart = (nextDay: string, nextClock: string) =>
    form.setValue('startsLocal', `${nextDay}T${nextClock}`, dirty)

  const saving = useFormSave(kept, {
    values,
    spec,
    name: 'the new meeting',
    back: {
      draw: (close) => (
        <NewMeetingDialog
          projectId={projectId}
          attendeeIds={attendeeIds}
          day={heldOn}
          name={name}
          onClose={close}
          {...(onMade ? { onMade } : {})}
          onSaved={close}
        />
      ),
    },
    write: async ({ values: given, make }) => {
      const values = { ...given, members: stillIn(given.members) }
      const made = await make(
        'meeting',
        (id) => createMeeting({ ...createBody(values), id: idFrom(meetingId, id) }),
        async (there) => {
          const patch = seriesPatch(values, there)
          if (Object.keys(patch).length === 0) return there
          const { startsLocal } = await patchSeries(there.meetingId, {
            ...patch,
            at: there.recurrenceId,
          })
          return (await readMoved(there.meetingId, values.startsLocal, startsLocal)) ?? there
        },
      )
      onMade?.(made.meetingId)
      return made
    },
    meta: { changes: ['meeting'], awaits: [meetingKeys.all] },
    saved: onSaved,
  })

  const formBox = useRef<HTMLFormElement>(null)
  const untitled = values.title.trim() === ''
  const { asked, said, refuse } = useWrongFields(formBox, [
    ...(untitled ? [{ label: 'Title', at: TITLE_ID }] : []),
    ...(day && clock ? [] : [{ label: 'Starts', at: START_ID }]),
    ...(values.rule && endsEarly(values.until, day)
      ? [{ label: 'Ends', at: 'meeting-until' }]
      : []),
    ...(isForNobody ? [{ label: 'Attending', at: ATTENDING_ID }] : []),
  ])
  const problem = asked && untitled
  const submit = async () => {
    if (!saving.busy && !refuse()) await form.handleSubmit(() => saving.send())()
  }

  return (
    <Modal
      title="New meeting"
      onClose={onClose}
      unsaved={saving.unsaved}
      initialFocus={titleField}
      // The footer carries Cancel, so the header has no second dismiss.
      dismissLabel={null}
    >
      <form
        ref={formBox}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        {...composing.bind}
        className="flex flex-col gap-5 px-5 py-4"
      >
        <WrongFields fields={said} not="created" />
        <div>
          {/* "No project" is a choice, not only the placeholder, so a picked project can be undone. */}
          <ProjectPicker
            value={values.projectId}
            onPick={(id) => form.setValue('projectId', id, dirty)}
            none="No project"
          />
          <label htmlFor={TITLE_ID} className={`${label} mt-3 block`}>
            Title
          </label>
          <input
            {...title}
            ref={(el) => {
              title.ref(el)
              titleField.current = el
            }}
            id={TITLE_ID}
            aria-invalid={problem || undefined}
            aria-describedby={problem ? `${TITLE_ID}-why` : undefined}
            placeholder="What is this meeting?"
            onKeyDown={(e) => {
              // isComposing: Enter confirms an IME candidate, it must not submit half a word.
              if (e.key === 'Enter' && !composing.composingNow(e)) {
                e.preventDefault()
                void submit()
              }
            }}
            className={`${field} mt-1.5 text-subject`}
          />
          {problem && (
            <p id={`${TITLE_ID}-why`} role="alert" className="mt-1 text-meta text-stop-t">
              Title is required
            </p>
          )}
        </div>

        {/* Each control has its own name: names are matched by substring, so a bare "Time" would
            also answer to "Time zone". */}
        <div>
          <span className={label}>Starts</span>
          <div id={START_ID} className="mt-1.5 flex flex-wrap gap-2">
            {/* The shared date picker, as every date in the app. */}
            <DayField
              label="Date"
              toward="coming"
              value={day || null}
              today={today}
              clearable={false}
              onChange={(next) => next && setStart(next, clock)}
              className="min-w-[9rem] flex-1"
            />
            <TimeField
              label="Start time"
              value={clock}
              onChange={(time) => setStart(day, time)}
              className={`${boxed} min-w-[7rem] flex-1`}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <div className="min-w-[12rem]">
            <span className={label}>Time zone</span>
            <div className="mt-1.5">
              <ZonePicker
                value={values.timeZone}
                onPick={(zone) => form.setValue('timeZone', zone, dirty)}
              />
            </div>
          </div>
          <div className="min-w-[7.5rem]">
            <span className={label}>Length</span>
            <div className="mt-1.5">
              <LengthPicker
                value={values.durationMinutes}
                onPick={(minutes) => form.setValue('durationMinutes', minutes, dirty)}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-8 gap-y-3">
          <div>
            <span className={label}>Repeats</span>
            <div className="mt-1.5">
              {/* Named after the day it falls on, so "Weekly on Tuesday" follows the date. */}
              <RepeatPicker
                startsLocal={values.startsLocal}
                today={today}
                value={values.rule}
                onPick={(rule) => form.setValue('rule', rule, dirty)}
              />
            </div>
          </div>
          {values.rule && (
            <div>
              <label htmlFor="meeting-until" className={label}>
                Ends
              </label>
              <div className="mt-1.5">
                <EndsPicker
                  id="meeting-until"
                  until={values.until}
                  start={day}
                  onChange={(end) => form.setValue('until', end, dirty)}
                />
              </div>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="meeting-place" className={label}>
            Location
          </label>
          <input
            id="meeting-place"
            {...form.register('location')}
            placeholder="A room, an address, or a link"
            className={`${field} mt-1.5`}
          />
        </div>

        <div>
          <span className={label}>Attending</span>
          <div id={ATTENDING_ID} className="mt-1.5" data-attending>
            {space.team ? (
              <MembersField
                team={space.team}
                start={values.members ?? 'team'}
                isWrong={asked && isForNobody}
                onSet={(members) => form.setValue('members', members, dirty)}
              />
            ) : (
              <AttendingPicker
                value={values.attendeeIds}
                onChange={(ids) => form.setValue('attendeeIds', ids, dirty)}
              />
            )}
          </div>
        </div>

        <FormNotices form={saving} />
        <DialogFooter
          title="New meeting"
          submit="Create"
          busy={saving.busy}
          onCancel={() => {
            saving.forget()
            onClose()
          }}
        />
      </form>
    </Modal>
  )
}
