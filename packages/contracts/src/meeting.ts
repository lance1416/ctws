import { z } from 'zod'
import {
  communicationId,
  communicationThreadId,
  fileId,
  idFrom,
  meetingId,
  personId,
  projectId,
  userId,
} from './id'
import {
  calendarDate,
  EVENT_YEARS,
  eventTimeZone,
  instant,
  noteText,
  ifStillOf,
  patchOf,
  replacedOf,
  titleText,
  viewQuery,
} from './common'
import { calendarEntriesResponse, WINDOW_REFUSED, windowIsBounded } from './calendar'
import { CHANNELS } from './channel'
import { pageInfo, pageQuery, LIST_PAGE, listSearch, listTotals } from './page'
import { signedBy, whoResponse } from './team'

/**
 * A meeting, after iCalendar's `VEVENT` (RFC 5545): a wall clock plus a zone and a duration, so a
 * weekly meeting stays at its local time across DST. `RRULE` is kept as the RFC's own string;
 * single occurrences are cancelled (`EXDATE`) or overridden (`RECURRENCE-ID`).
 */

const title = titleText
const location = z.string().trim().min(1).max(500)
const joinUrl = z
  .url()
  .max(2000)
  .refine((u) => /^https?:\/\//i.test(u), { message: 'expected an http(s) url' })
const note = noteText

/** A wall clock with no zone, `YYYY-MM-DDTHH:mm`, as a `datetime-local` control produces. */
export const localTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'expected a local time like 2026-10-20T09:00')
  .refine((v) => {
    // Runs after a failed pattern too, so a value with no `T` must not throw.
    const [date = '', clock = ''] = v.split('T')
    const [y, m, d] = date.split('-').map(Number) as [number, number, number]
    const [hh, mm] = clock.split(':').map(Number) as [number, number]
    const at = new Date(Date.UTC(y, m - 1, d, hh, mm))
    return (
      at.getUTCFullYear() === y &&
      at.getUTCMonth() === m - 1 &&
      at.getUTCDate() === d &&
      hh < 24 &&
      mm < 60
    )
  }, 'not a real local time')
  // A series is expanded from its start, so a start far from now is work on every read.
  .refine((v) => {
    const year = Number(v.slice(0, 4))
    return year >= EVENT_YEARS.min && year <= EVENT_YEARS.max
  }, 'that is not a date anybody is meeting on')

/** Minutes; at most a day and a half. */
const durationMinutes = z
  .number()
  .int()
  .min(1)
  .max(60 * 36)

/** The `RRULE` body, length only: the server checks it with the library that expands it (422). */
const rrule = z.string().trim().min(1).max(500)

/**
 * `UNTIL` is in the same naive wall-clock space as the series' start, stamped `Z`, so a series
 * ends at the local time it names; a real UTC instant would end it an evening early west of
 * Greenwich.
 */
const UNTIL_STAMP = /^UNTIL=(\d{4})(\d{2})(\d{2})T\d{6}Z$/i

const ruleParts = (rule: string) =>
  rule
    .replace(/^RRULE:/i, '')
    .split(';')
    .filter((part) => part !== '')

/**
 * The same rule, ending at `last`: a wall clock `YYYY-MM-DDTHH:mm:ss` in the series' zone,
 * inclusive. A rule ends one way, so `COUNT` goes too. With `last` null the rule never ends.
 */
export function ruleEndingAt(rule: string, last: string | null): string {
  const body = ruleParts(rule).filter((p) => !/^UNTIL=/i.test(p))
  if (last === null) return body.join(';')
  const stamp = `${last.replaceAll('-', '').replaceAll(':', '')}Z`
  return [...body.filter((p) => !/^COUNT=/i.test(p)), `UNTIL=${stamp}`].join(';')
}

/** The day a rule stops on, as `YYYY-MM-DD`, or null when it never does. */
export function ruleEndDay(rule: string | null): string | null {
  for (const part of rule ? ruleParts(rule) : []) {
    const found = UNTIL_STAMP.exec(part)
    if (found) return `${found[1]}-${found[2]}-${found[3]}`
  }
  return null
}

export const meetingParams = z.object({ id: meetingId }).strict()

/** What a meeting is; null clears a field. A new one needs its title, time and length. */
const meetingFields = {
  title,
  startsLocal: localTime,
  timeZone: eventTimeZone,
  durationMinutes,
  rrule: rrule.nullable(),
  location: location.nullable(),
  /** A link to join: "Join" is shown when there is one. */
  joinUrl: joinUrl.nullable(),
  note: note.nullable(),
  projectId: projectId.nullable(),
  /** Of a private workspace only: a team has `members`. */
  attendeeIds: z.array(personId).max(50),
  /**
   * Of a team only: everybody in it, also who joins later, or these. Nothing said: everybody for a
   * new meeting, as it is for a change, and as the series had it for one that goes on from a date.
   */
  members: z.union([z.literal('team'), z.array(userId).max(50)]),
}

export const createMeetingBody = z
  .object({
    /** Named by the page: a create sent again with it makes no other. */
    id: meetingId,
    ...meetingFields,
  })
  .partial()
  .required({ title: true, startsLocal: true, timeZone: true, durationMinutes: true })
  .strict()
export type CreateMeetingBody = z.infer<typeof createMeetingBody>

const { attendeeIds: _people, ...teamsFields } = meetingFields

/**
 * The whole series: what a change to it changes for every occurrence. With `at`, the meeting that
 * was on the screen, `startsLocal` is that meeting's new time and every meeting moves as it does;
 * without it, `startsLocal` is the series' own start.
 */
export const updateSeriesBody = z
  .object({
    ...meetingFields,
    at: localTime,
    /** With `at`, its `startsLocal` is that meeting's. Members who have left since do not count. */
    ifStill: ifStillOf(teamsFields),
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== 'at' && k !== 'ifStill'), {
    message: 'expected at least one field',
  })
export type UpdateSeriesBody = z.infer<typeof updateSeriesBody>

/** One occurrence may differ from its series only in when it is and how long it lasts. */
const occurrenceValues = { startsLocal: localTime, durationMinutes }
export const updateOccurrenceBody = patchOf({
  ...occurrenceValues,
  ifStill: ifStillOf(occurrenceValues),
})
export type UpdateOccurrenceBody = z.infer<typeof updateOccurrenceBody>

/**
 * The series from one occurrence on, continued as a new series with these changes: the old one
 * ends just before `from`, so the past stays as it happened.
 */
export const successorBody = z
  .object({ from: localTime, ...z.object(meetingFields).partial().shape })
  .strict()
  .refine((b) => Object.keys(b).some((k) => k !== 'from'), {
    message: 'expected at least one field',
  })
export type SuccessorBody = z.infer<typeof successorBody>

/** A change to a series, not made: that of `updateSeriesBody`, or with `from`, of `successorBody`. */
export const lostBody = z
  .object({ ...meetingFields, at: localTime, from: localTime })
  .partial()
  .strict()
  .refine((b) => b.at === undefined || b.from === undefined, {
    message: 'a change is of the whole series or from a date on',
    path: ['from'],
  })
export type LostBody = z.infer<typeof lostBody>

/** How many dates changed on their own have no place in the series after that change. */
export const lostResponse = z.object({
  /** With a time or length of their own. */
  moved: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
})
export type LostResponse = z.infer<typeof lostResponse>

/** One occurrence, by its series and the local time the rule gave it. */
export const occurrenceParams = z.object({ id: meetingId, recurrenceId: localTime }).strict()

/**
 * Every occurrence from one on: cancelling them ends the series there. `held` is how many of them
 * have begun already, as the person was told: without the right number none is cancelled.
 */
export const occurrencesFromQuery = z
  .object({ from: localTime, held: z.coerce.number().int().nonnegative().optional() })
  .strict()

/** The last message or meeting with someone before one occurrence. */
const contactBefore = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('communication'),
    id: communicationId,
    threadId: communicationThreadId,
    at: instant,
    /** How its thread stands today: mine to answer, theirs, or neither. */
    turn: z.enum(['them', 'me']).nullable(),
    /** That thread's last message's channel, and the day of its turn; null where no turn is said. */
    channel: z.enum(CHANNELS).nullable(),
    followUpOn: calendarDate.nullable(),
  }),
  z.object({ type: z.literal('meeting'), id: meetingId, recurrenceId: localTime, at: instant }),
])
export type ContactBefore = z.infer<typeof contactBefore>

/** Who attends and was in touch before; someone never in touch is left out. */
export const contactsBeforeResponse = z.object({
  contacts: z.array(z.object({ personId, last: contactBefore })),
})

/**
 * Who of the team takes part; for the whole team, whoever is in it now. Null in a private
 * workspace.
 */
const members = z.object({ wholeTeam: z.boolean(), people: z.array(whoResponse) }).nullable()

/** Of the series, or of this part of one that was changed from a date on. */
const signed = { ...signedBy, createdAt: instant, updatedAt: instant }

/** A series as it is stored: the rule and what every occurrence shares. */
export const meetingSeries = z.object({
  id: meetingId,
  title: z.string(),
  /** The first occurrence: a wall clock in `timeZone`. */
  startsLocal: localTime,
  timeZone: eventTimeZone,
  durationMinutes: z.number().int(),
  rrule: z.string().nullable(),
  location: z.string().nullable(),
  joinUrl: z.string().nullable(),
  note: z.string().nullable(),
  projectId: projectId.nullable(),
  projectName: z.string().nullable(),
  attendees: z.array(z.object({ id: personId, name: z.string(), avatarId: fileId.nullable() })),
  members,
  ...signed,
  /**
   * A series changed "from this one on" goes on as another: the ids of all of its parts, earliest
   * first, this one among them. One never changed so is its only part.
   */
  parts: z.array(meetingId),
})
export type MeetingSeries = z.infer<typeof meetingSeries>

/** What a change to a whole series is known by, to undo it; null where its fields say it all. */
export const changedAs = { change: z.uuid().nullable() }
/** A change of a series answers, in a team, what its own fields were, whatever date it names. */
const seriesReplaced = replacedOf(teamsFields)
export const changedSeries = meetingSeries.extend({ ...changedAs, ...seriesReplaced })
export const takeBackBody = z.object({ change: z.uuid() })

/** One occurrence of a meeting, as every read returns it. */
export const meetingOccurrence = z.object({
  /** The series. */
  meetingId,
  /** The local time the rule gave this occurrence; it does not change when the occurrence moves. */
  recurrenceId: localTime,
  title: z.string(),
  /** Where it actually is, after an override: a wall clock in `timeZone`. */
  startsLocal: localTime,
  timeZone: eventTimeZone,
  durationMinutes: z.number().int(),
  startsAt: instant,
  endsAt: instant,
  rrule: z.string().nullable(),
  /** True when this occurrence differs from its series. */
  overridden: z.boolean(),
  location: z.string().nullable(),
  joinUrl: z.string().nullable(),
  note: z.string().nullable(),
  projectId: projectId.nullable(),
  projectName: z.string().nullable(),
  attendees: z.array(z.object({ id: personId, name: z.string(), avatarId: fileId.nullable() })),
  members,
  ...signed,
  /** Who was at a date already held and has been deleted since: a name, and no page. */
  deletedAttendees: z.array(z.object({ id: personId, name: z.string() })),
})
export type MeetingOccurrence = z.infer<typeof meetingOccurrence>

export const changedOccurrence = meetingOccurrence.extend(replacedOf(occurrenceValues))
/** The first of a series that takes over, or of the series itself where all of it was changed. */
export const continuedSeries = meetingOccurrence.extend({ ...changedAs, ...seriesReplaced })

type OccurrenceName = Pick<MeetingOccurrence, 'meetingId' | 'recurrenceId'>

/**
 * One occurrence as a single string, `<series uuid>:<recurrence id>`: its calendar entry's id and
 * its key in a list. A series shows several times on one grid, so the series id alone is not one.
 */
export const occurrenceKey = (o: OccurrenceName): string => `${o.meetingId}:${o.recurrenceId}`

/**
 * Every meeting (`view=all`): a series is one row, at its next occurrence not yet over, else at
 * its last. Coming first, the nearest first, then past, the newest first. With `notes=none` the
 * rows are instead every occurrence already held with no note, the newest first.
 */
export const meetingListQuery = viewQuery('all', {
  /** In the title, the place or the name of someone in it. */
  q: listSearch,
  notes: z.literal('none').optional(),
  projectId: projectId.optional(),
  with: personId.optional(),
  ...pageQuery(LIST_PAGE),
})
export type MeetingListQuery = z.input<typeof meetingListQuery>

const meetingListRow = meetingOccurrence.extend({
  part: z.enum(['coming', 'past']),
  /** The last one held, of a series whose row is a coming one. */
  lastHeld: z.object({ recurrenceId: localTime, startsAt: instant }).nullable(),
  /** How many dates of the meeting were held with no note. */
  unwritten: z.number().int().nonnegative(),
  /** How many dates of it were held before the one this row shows. */
  earlier: z.number().int().nonnegative(),
})
export type MeetingListRow = z.infer<typeof meetingListRow>

export const meetingListResponse = z.object({
  meetings: z.array(meetingListRow),
  ...listTotals,
  /** Of `total`, how many are coming and how many past: the two heads. */
  coming: z.number().int().nonnegative(),
  past: z.number().int().nonnegative(),
  months: z.array(
    z.object({
      part: z.enum(['coming', 'past']),
      month: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
  /** The filter's own number, the same whatever is asked. */
  counts: z.object({ noNotes: z.number().int().nonnegative() }),
  page: pageInfo,
})
export type MeetingListResponse = z.infer<typeof meetingListResponse>

/** The occurrence an `occurrenceKey` names. A uuid has no colon, so the first one splits it. */
export function parseOccurrenceKey(key: string): OccurrenceName {
  const at = key.indexOf(':')
  return { meetingId: idFrom(meetingId, key.slice(0, at)), recurrenceId: key.slice(at + 1) }
}

/**
 * Series expanded per page. A page holds every occurrence in the window of up to this many series,
 * so occurrences are in time order within a page, not across pages.
 */
const MEETING_SERIES_PAGE = 500

const meetingWindow = { from: calendarDate, to: calendarDate, ...pageQuery(MEETING_SERIES_PAGE) }

/** Inclusive at both ends. */
export const meetingsQuery = z
  .object(meetingWindow)
  .strict()
  .refine(windowIsBounded, { message: WINDOW_REFUSED, path: ['to'] })

export const meetingCalendarView = viewQuery('calendar', meetingWindow).refine(windowIsBounded, {
  message: WINDOW_REFUSED,
  path: ['to'],
})

export const meetingsResponse = z.object({
  meetings: z.array(meetingOccurrence),
  page: pageInfo,
})

export const meetingEntriesResponse = calendarEntriesResponse.extend({ page: pageInfo })

/** At most this many occurrences of one series in a page: a window is at most a year of days. */
const SERIES_OCCURRENCE_PAGE = 400

/**
 * One series' occurrences over days in the account's zone, inclusive, in time order or the
 * reverse. A window given one end reaches `MAX_CALENDAR_SPAN_DAYS` from it, so the nearest
 * occurrence after a day is `from=<day>&limit=1` and the latest before it `to=<day>&order=desc`.
 * With `parts=all` and no `from`, it reaches back to where the series starts, however long ago:
 * what counts the meetings held counts them all.
 */
export const seriesOccurrencesQuery = z
  .object({
    from: calendarDate.optional(),
    to: calendarDate.optional(),
    order: z.enum(['asc', 'desc']).default('asc'),
    /** The meetings of every part of the series, not of the one named alone. */
    parts: z.literal('all').optional(),
    ...pageQuery(SERIES_OCCURRENCE_PAGE),
  })
  .strict()
  .refine((q) => q.from !== undefined || q.to !== undefined, {
    message: 'expected a window: from, to or both',
    path: ['from'],
  })
  .refine(windowIsBounded, { message: WINDOW_REFUSED, path: ['to'] })

export const cancelSeriesQuery = z.object({ parts: z.literal('all').optional() }).strict()

export const seriesOccurrencesResponse = z.object({
  occurrences: z.array(meetingOccurrence),
  page: pageInfo,
})
