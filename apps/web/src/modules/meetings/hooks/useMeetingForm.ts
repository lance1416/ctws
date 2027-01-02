import {
  personId,
  projectId,
  ruleEndDay,
  userId,
  workspaceId,
  type CreateMeetingBody,
  type MeetingOccurrence,
  type ProjectId,
  type UpdateSeriesBody,
} from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { space } from '../../../platform/http/space'
import { toDayTimeInput } from '../../../platform/time/dates'
import { typedUrl } from '../../../shell/webLinks'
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
  /** Who of a team attends; none in a private workspace, nor in a form an older version kept. */
  members: z.union([z.literal('team'), z.array(userId).min(1)]).nullish(),
  note: z.string(),
  /** The team a new one goes to, where that is not the workspace of the page. */
  team: workspaceId.nullish(),
})
export type MeetingForm = z.infer<typeof meetingForm>
/** Who of a team attends: all of it, whoever joins, or some. */
export type MeetingMembers = NonNullable<MeetingForm['members']>

/** Where a new meeting starts, `now` being the account's wall clock. */
function startOn(day: string | null, now: string): string {
  const today = now.slice(0, 10)
  const hour = Number(now.slice(11, 13))
  const at = (on: string, h: number) => `${on}T${String(h).padStart(2, '0')}:00`
  // On the hour exactly, that hour has not passed.
  const next = now.endsWith(':00') ? hour : hour + 1
  if ((day ?? today) !== today || next <= DEFAULT_HOUR) return at(day ?? today, DEFAULT_HOUR)
  return next < 24 ? at(today, next) : at(addDays(today, 1), 0)
}

/**
 * A new meeting's form, in the account's zone: on `day`, else today, at the default hour, or at the
 * next full hour when that has passed today. In a project when made from one.
 */
export const newMeeting = (
  day: string | null,
  accountZone: string,
  now: Date,
  projectId: ProjectId | null = null,
): MeetingForm => ({
  title: '',
  startsLocal: startOn(day, toDayTimeInput(now.toISOString(), accountZone)),
  timeZone: accountZone,
  durationMinutes: DEFAULT_MINUTES,
  rule: null,
  until: null,
  location: '',
  joinUrl: null,
  projectId,
  attendeeIds: [],
  members: space.team ? 'team' : null,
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
  members:
    meeting.members &&
    (meeting.members.wholeTeam ? 'team' : meeting.members.people.map((p) => p.id)),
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
    ...(v.members ? { members: v.members } : {}),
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
  // Nothing to say of it in a private workspace.
  ...(v.members && { members: v.members }),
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
    // Words that are no address are sent as they are, to be refused, not to take the link away.
    patch.joinUrl = typedUrl(v.joinUrl) ?? (v.joinUrl.trim() || null)
  }
  return patch
}

/** The form both the dialog and the pane draw, and whether it can be sent as it stands. */
export function useMeetingForm(opened: MeetingForm) {
  const form = useForm<MeetingForm>({
    resolver: zodResolver(meetingForm),
    defaultValues: opened,
    // Where the caret goes on a refusal is the form's to say (`useWrongFields`).
    shouldFocusError: false,
  })
  const values = form.watch()
  return { form, values, ready: meetingForm.safeParse(values).success }
}
