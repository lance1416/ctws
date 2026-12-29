import {
  personId,
  projectId,
  ruleEndDay,
  type CreateMeetingBody,
  type MeetingOccurrence,
  type ProjectId,
  type UpdateSeriesBody,
} from '@ctws/contracts'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { typedUrl } from '../../../shell/resources'
import { DEFAULT_HOUR, DEFAULT_MINUTES, withUntil } from '../api'

/**
 * A meeting's fields as the new-meeting dialog and the pane's form hold them. The rule is held
 * without its ending, which has a control of its own: a weekly meeting that stops in December is
 * still "Weekly" in the menu. It needs a title and both halves of when it starts.
 */
export const meetingForm = z.object({
  title: z.string().refine((t) => t.trim() !== ''),
  startsLocal: z.string().refine((s) => s.split('T').every((part) => part !== '')),
  timeZone: z.string(),
  durationMinutes: z.number(),
  rule: z.string().nullable(),
  until: z.string().nullable(),
  location: z.string(),
  /** A link to join kept beside a place of its own; null when one field says where it is. */
  joinUrl: z.string().nullable(),
  projectId: projectId.nullable(),
  attendeeIds: z.array(personId),
  note: z.string(),
})
export type MeetingForm = z.infer<typeof meetingForm>

/**
 * A new meeting's form: on `day` at the default hour, in the account's zone; in a project when made
 * from one.
 */
export const newMeeting = (
  day: string,
  accountZone: string,
  projectId: ProjectId | null = null,
): MeetingForm => ({
  title: '',
  startsLocal: `${day}T${String(DEFAULT_HOUR).padStart(2, '0')}:00`,
  timeZone: accountZone,
  durationMinutes: DEFAULT_MINUTES,
  rule: null,
  until: null,
  location: '',
  joinUrl: null,
  projectId,
  attendeeIds: [],
  note: '',
})

/**
 * Where a meeting is, as the form has it. One field holds the place or the link; a meeting with a
 * link to join and a place of its own besides shows the two.
 */
function whereOf({ location, joinUrl }: MeetingOccurrence) {
  const apart = !!joinUrl && !!location && location !== joinUrl
  return { location: location ?? joinUrl ?? '', joinUrl: apart ? joinUrl : null }
}

/** The form opened on an occurrence. */
export const meetingValues = (meeting: MeetingOccurrence): MeetingForm => ({
  title: meeting.title,
  startsLocal: meeting.startsLocal,
  timeZone: meeting.timeZone,
  durationMinutes: meeting.durationMinutes,
  rule: meeting.rrule ? withUntil(meeting.rrule, null) : null,
  until: ruleEndDay(meeting.rrule),
  ...whereOf(meeting),
  projectId: meeting.projectId,
  attendeeIds: meeting.attendees.map((p) => p.id),
  note: meeting.note ?? '',
})

/** What Create sends: what is empty is left out. */
export function createBody(v: MeetingForm): CreateMeetingBody {
  return {
    title: v.title.trim(),
    startsLocal: v.startsLocal,
    timeZone: v.timeZone,
    durationMinutes: v.durationMinutes,
    ...(v.rule ? { rrule: withUntil(v.rule, v.until) } : {}),
    ...(v.location.trim() ? { location: v.location.trim() } : {}),
    ...(v.projectId ? { projectId: v.projectId } : {}),
    ...(v.attendeeIds.length > 0 ? { attendeeIds: v.attendeeIds } : {}),
    ...(v.note.trim() ? { note: v.note.trim() } : {}),
  }
}

/** A form's fields as the server takes them, those that say what the meeting is. */
const described = (v: MeetingForm) => ({
  title: v.title.trim(),
  timeZone: v.timeZone,
  location: v.location.trim() || null,
  projectId: v.projectId,
  attendeeIds: v.attendeeIds,
  note: v.note.trim() || null,
})

/** The same, whatever the order people were picked in. */
const same = (a: unknown, b: unknown) =>
  JSON.stringify(Array.isArray(a) ? [...a].sort() : a) ===
  JSON.stringify(Array.isArray(b) ? [...b].sort() : b)

/**
 * What Save sends for `meeting`: what was changed from `opened`, and no more. What is sent says which of the
 * series' meetings it can be for, and a rule or time sent moves them.
 */
export function seriesPatch(
  v: MeetingForm,
  meeting: MeetingOccurrence,
  opened = meetingValues(meeting),
): UpdateSeriesBody {
  const before = described(opened)
  const patch: UpdateSeriesBody = Object.fromEntries(
    Object.entries(described(v)).filter(
      ([key, value]) => !same(value, before[key as keyof typeof before]),
    ),
  )
  // The rule is compared as the form reads it, not as stored: the server ends a split series a
  // minute before the split, which `withUntil` would rewrite to the end of that day.
  if (v.rule !== opened.rule || v.until !== opened.until) {
    patch.rrule = v.rule === null ? null : withUntil(v.rule, v.until)
  }
  if (v.startsLocal !== opened.startsLocal) patch.startsLocal = v.startsLocal
  if (v.durationMinutes !== opened.durationMinutes) patch.durationMinutes = v.durationMinutes
  // Join opens what the form showed: a link written over in the one field goes with it.
  if (v.joinUrl === null) {
    if (meeting.joinUrl && 'location' in patch) patch.joinUrl = null
  } else if (v.joinUrl !== opened.joinUrl) {
    patch.joinUrl = typedUrl(v.joinUrl)
  }
  return patch
}

/** The form both the dialog and the pane draw, and whether it can be sent as it stands. */
export function useMeetingForm(opened: MeetingForm) {
  const form = useForm<MeetingForm>({
    resolver: zodResolver(meetingForm),
    defaultValues: opened,
    // Save is disabled until it can be sent; nothing is said, so focus stays where it is.
    shouldFocusError: false,
  })
  const values = form.watch()
  return { form, values, ready: meetingForm.safeParse(values).success }
}
