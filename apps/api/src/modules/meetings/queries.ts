import {
  type CalendarEntry,
  DAY_MS,
  type FileId,
  type MeetingId,
  type PersonId,
  type ProjectId,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { type LocalTime, localOf } from '../../platform/zone'
import { rowsOf } from '../../platform/db/raw'
import { type Reader, scoped, within } from '../../platform/db/scope'
import { anyOf } from '../../platform/db/sql'
import { groupBy } from '../../platform/values'
import { signed, signersOf, whoAre } from '../../shell/members'
import { projectNameSql } from '../../shell/projects'
import { type Members, membersIn, takesPart } from './members'
import { type Exception, type Occurrence, occurrencesIn } from './occurrences'
import { partsOf } from './parts'
import { meetingExceptions, meetings } from './tables'
import { OccurrenceCancelledError } from './errors'
import { windowOf } from './zone'
import { NotFound } from '../../platform/errors'
import { type Page, type PageAsked, pageOf, spanOf } from '../../platform/db/page'

type Attendee = { id: PersonId; name: string; avatarId: FileId | null }

/** Who made a series and who changed it last; nobody in a private workspace. */
type Made = ReturnType<typeof signed>

/** A row is a series: with its rule and exceptions it describes every occurrence. */
export type SeriesRow = typeof meetings.$inferSelect & {
  projectName: string | null
  attendees: Attendee[]
  deletedAttendees: DeletedAttendee[]
  members: Members
  exceptions: Exception[]
} & Made

const attendeeRow = z.object({
  meetingId: z.string(),
  id: z.string(),
  name: z.string(),
  avatarId: z.string().nullable(),
})

/** The live people in each meeting, by name as a page lists them. */
export async function attendeesOf(
  q: Queryable,
  meetingIds: readonly MeetingId[],
): Promise<Map<string, Attendee[]>> {
  if (meetingIds.length === 0) return new Map()
  const result = await q.execute(sql`
    select a.meeting_id as "meetingId", p.id, p.name, p.avatar_id as "avatarId"
    from meeting_attendees a
    join people p on p.id = a.person_id and p.deleted_at is null
    where a.meeting_id in (${sql.join(
      meetingIds.map((id) => sql`${id}`),
      sql`, `,
    )})
    order by a.meeting_id, p.name collate "C", p.id
  `)
  return groupBy(
    rowsOf(result, attendeeRow),
    (r) => r.meetingId,
    (r): Attendee => ({
      id: r.id as PersonId,
      name: r.name,
      avatarId: r.avatarId as FileId | null,
    }),
  )
}

const deletedRow = z.object({
  meetingId: z.string(),
  id: z.string(),
  name: z.string(),
  deletedAt: z.coerce.date(),
})
type DeletedAttendee = { id: PersonId; name: string; deletedAt: Date }

/** Who was in each meeting and has been deleted since, by the name they had. */
export async function deletedAttendeesOf(
  q: Queryable,
  meetingIds: readonly MeetingId[],
): Promise<Map<string, DeletedAttendee[]>> {
  if (meetingIds.length === 0) return new Map()
  const result = await q.execute(sql`
    select a.meeting_id as "meetingId", t.object_id as id, t.title as name,
      t.deleted_at as "deletedAt"
    from meeting_deleted_attendees a
    join tombstones t on t.object_type = 'person' and t.object_id = a.person_id
    where a.meeting_id = ${anyOf(meetingIds)}
    order by a.meeting_id, t.title collate "C", t.object_id`)
  return groupBy(
    rowsOf(result, deletedRow),
    (r) => r.meetingId,
    ({ id, name, deletedAt }): DeletedAttendee => ({ id: id as PersonId, name, deletedAt }),
  )
}

/** Those of them who were still here when a date began. */
export const wereAt = (deleted: readonly DeletedAttendee[], startsAt: Date) =>
  deleted.filter((d) => startsAt <= d.deletedAt).map(({ id, name }) => ({ id, name }))

/** One occurrence, with what a reader needs of its series. */
export type OccurrenceRow = Occurrence & {
  meetingId: MeetingId
  title: string
  rrule: string | null
  overridden: boolean
  location: string | null
  joinUrl: string | null
  note: string | null
  projectId: ProjectId | null
  projectName: string | null
  attendees: Attendee[]
  /** Of a date already held, who was there and has been deleted since. */
  deletedAttendees: { id: PersonId; name: string }[]
  members: Members
  createdAt: Date
  updatedAt: Date
} & Made

const SELECTED = {
  meeting: meetings,
  projectName: projectNameSql(meetings.projectId),
}
type Selected = {
  meeting: typeof meetings.$inferSelect
  projectName: string | null
}

/** Whose meetings are read, and whether they have members. */
type Whose = Pick<Reader, 'workspaceId' | 'isTeam'>

/** Attaches who attends and the exceptions to a page of series, a query or two for each. */
async function hydrate(q: Queryable, whose: Whose, rows: Selected[]): Promise<SeriesRow[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.meeting.id)
  const series = rows.map((r) => r.meeting)
  const [attending, deleted, membersOf, who, found] = await Promise.all([
    attendeesOf(q, ids),
    deletedAttendeesOf(q, ids),
    whose.isTeam ? membersIn(q, whose.workspaceId, ids) : null,
    whoAre(q, signersOf(whose, series)),
    q.select().from(meetingExceptions).where(inArray(meetingExceptions.meetingId, ids)),
  ])
  const exceptionsOf = groupBy(
    found,
    (e) => e.meetingId,
    (e): Exception => ({
      recurrenceId: e.recurrenceId,
      cancelled: e.cancelled,
      startsLocal: e.startsLocal,
      durationMinutes: e.durationMinutes,
    }),
  )
  // A deleted project is kept on the row for history, but the page names only a live one.
  return rows.map(({ meeting, projectName }) => ({
    ...meeting,
    projectId: projectName === null ? null : meeting.projectId,
    projectName,
    attendees: attending.get(meeting.id) ?? [],
    deletedAttendees: deleted.get(meeting.id) ?? [],
    members: membersOf?.(meeting) ?? null,
    ...signed(meeting, who),
    exceptions: exceptionsOf.get(meeting.id) ?? [],
  }))
}

const asSeries = (s: SeriesRow) => ({
  startsLocal: s.startsLocal,
  timeZone: s.timeZone,
  durationMinutes: s.durationMinutes,
  rrule: s.rrule,
})

export function expand(series: SeriesRow, window: Window): OccurrenceRow[] {
  const overridden = new Set(
    series.exceptions.filter((e) => !e.cancelled).map((e) => e.recurrenceId),
  )
  return occurrencesIn(asSeries(series), series.exceptions, window).map((o) => ({
    ...o,
    meetingId: series.id,
    title: series.title,
    rrule: series.rrule,
    overridden: overridden.has(o.recurrenceId),
    location: series.location,
    joinUrl: series.joinUrl,
    note: series.note,
    projectId: series.projectId,
    projectName: series.projectName,
    attendees: series.attendees,
    deletedAttendees: wereAt(series.deletedAttendees, o.startsAt),
    members: series.members,
    madeBy: series.madeBy,
    changedBy: series.changedBy,
    createdAt: series.createdAt,
    updatedAt: series.updatedAt,
  }))
}

type Window = { from: Date; to: Date }

/** Series whose span (see `seriesBounds`) meets the window: the only ones with an occurrence in it. */
const meets = (window: Window) =>
  and(
    lt(meetings.firstStartsAt, window.to),
    or(isNull(meetings.lastEndsAt), gt(meetings.lastEndsAt, window.from)),
  )

const selectSeries = (q: Queryable, workspaceId: WorkspaceId, which: MeetingId | Window) =>
  q
    .select(SELECTED)
    .from(meetings)
    .where(
      within(
        scoped(meetings, workspaceId),
        typeof which === 'string' ? eq(meetings.id, which) : meets(which),
      ),
    )
    .orderBy(asc(meetings.startsLocal), asc(meetings.id))

/** Every live series in this workspace, however long ago it ran. */
export async function allSeries(q: Queryable, whose: Whose): Promise<SeriesRow[]> {
  const rows = await q.select(SELECTED).from(meetings).where(scoped(meetings, whose.workspaceId))
  return hydrate(q, whose, rows)
}

/** These series, in any order, with what each needs to be expanded. */
export async function seriesOf(
  q: Queryable,
  whose: Whose,
  ids: readonly string[],
): Promise<SeriesRow[]> {
  if (ids.length === 0) return []
  const rows = await q
    .select(SELECTED)
    .from(meetings)
    .where(within(scoped(meetings, whose.workspaceId), sql`${meetings.id} = ${anyOf(ids)}`))
  return hydrate(q, whose, rows)
}

/** A page of the series that meet a window, each to be expanded over it whole. */
async function seriesPage(
  q: Queryable,
  whose: Whose,
  window: Window,
  asked: PageAsked,
): Promise<Page<SeriesRow>> {
  const span = spanOf(asked)
  const rows = await selectSeries(q, whose.workspaceId, window)
    .limit(span.limit)
    .offset(span.offset)
  const { rows: page, ...info } = pageOf(rows, asked)
  return { rows: await hydrate(q, whose, page), ...info }
}

/** One live series in this workspace. Missing, deleted and foreign ids all read as not found. */
export async function getMeeting(q: Queryable, whose: Whose, id: MeetingId): Promise<SeriesRow> {
  const [series] = await hydrate(q, whose, await selectSeries(q, whose.workspaceId, id))
  if (!series) throw new NotFound('Meeting')
  return series
}

/** `getMeeting`, with the row locked first, so an edit reads the series only once it is held. */
export async function lockMeeting(tx: Tx, whose: Whose, id: MeetingId): Promise<SeriesRow> {
  const [row] = await tx
    .select({ id: meetings.id })
    .from(meetings)
    .where(within(scoped(meetings, whose.workspaceId), eq(meetings.id, id)))
    .for('update')
  if (!row) throw new NotFound('Meeting')
  return getMeeting(tx, whose, id)
}

/**
 * Every occurrence between two instants of a page of series, which is how events in many zones
 * are compared. In time order within the page.
 */
export async function listOccurrences(
  q: Queryable,
  whose: Whose,
  window: Window,
  asked: PageAsked,
): Promise<Page<OccurrenceRow>> {
  const { rows, page } = await seriesPage(q, whose, window, asked)
  const occurrences = rows
    .flatMap((s) => expand(s, window))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  return { rows: occurrences, page }
}

/**
 * One series' occurrences over a window, in time order or the reverse, a page at a time. Missing,
 * deleted and foreign ids all read as not found.
 */
export async function seriesOccurrences(
  q: Queryable,
  whose: Whose,
  id: MeetingId,
  window: Window,
  order: 'asc' | 'desc',
  asked: PageAsked,
  /** Those of every part of the series, or of this one alone. */
  whole = false,
  /** No first day was asked: the whole series is read from where it starts. */
  fromStart = false,
): Promise<Page<OccurrenceRow>> {
  const named = await getMeeting(q, whose, id)
  const parts = whole ? await partsOf(q, whose.workspaceId, id) : [id]
  const series = await Promise.all(
    parts.map((part) => (part === id ? named : getMeeting(q, whose, part))),
  )
  // A day before the first, which the earliest part's own times say.
  const reach = fromStart
    ? {
        ...window,
        from: new Date(Math.min(...series.map((s) => s.firstStartsAt.getTime())) - DAY_MS),
      }
    : window
  const all = series
    .flatMap((s) => expand(s, reach))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
  const { limit, offset } = spanOf(asked)
  return pageOf((order === 'asc' ? all : all.reverse()).slice(offset, offset + limit), asked)
}

/** A window around a local time, wide enough for any zone. */
function around(recurrenceId: LocalTime): Window {
  const at = Date.parse(`${recurrenceId}:00Z`)
  return { from: new Date(at - 2 * DAY_MS), to: new Date(at + 2 * DAY_MS) }
}

/** That date of the series as it is now; none when it is cancelled, or the rule does not make it. */
export function occurrenceIn(
  series: SeriesRow,
  recurrenceId: LocalTime,
): OccurrenceRow | undefined {
  // Searched where it is now: an override can move it out of the days around its original slot.
  const at =
    series.exceptions.find((e) => e.recurrenceId === recurrenceId)?.startsLocal ?? recurrenceId
  return expand(series, around(at)).find((o) => o.recurrenceId === recurrenceId)
}

/** One occurrence by its series and recurrence id. */
export async function getOccurrence(
  q: Queryable,
  whose: Whose,
  id: MeetingId,
  recurrenceId: LocalTime,
): Promise<OccurrenceRow> {
  const series = await getMeeting(q, whose, id)
  const one = occurrenceIn(series, recurrenceId)
  if (one) return one
  const cancelled = series.exceptions.some((e) => e.recurrenceId === recurrenceId && e.cancelled)
  if (cancelled) {
    assertOccurs(series, recurrenceId)
    throw new OccurrenceCancelledError()
  }
  throw new NotFound('Occurrence')
}

/**
 * Only a recurrence id the rule produces names an occurrence. Exceptions are ignored, so a moved
 * or cancelled occurrence can still be edited again.
 */
export function assertOccurs(series: SeriesRow, recurrenceId: LocalTime): void {
  const found = occurrencesIn(asSeries(series), [], around(recurrenceId))
  if (!found.some((o) => o.recurrenceId === recurrenceId)) throw new NotFound('Occurrence')
}

/** An occurrence for the shell's calendar, on the day it falls on in the account's zone. */
const toEntry = (m: OccurrenceRow, zone: string): CalendarEntry => ({
  type: 'meeting',
  id: m.meetingId,
  kind: 'occurrence',
  recurrenceId: m.recurrenceId,
  day: localOf(m.startsAt, zone).slice(0, 10),
  title: m.title,
  startsAt: m.startsAt.toISOString(),
  endsAt: m.endsAt.toISOString(),
  timeZone: m.timeZone,
  turns: null,
  joinUrl: m.joinUrl,
  done: false,
  repeats: m.rrule !== null,
  projectId: m.projectId,
  projectName: m.projectName,
  assignee: null,
  members: m.members && !m.members.wholeTeam ? m.members.people : null,
})

/** Occurrences for the shell's calendar. */
export async function meetingEntries(
  q: Queryable,
  reader: Reader,
  range: { from: string; to: string },
  asked: PageAsked,
): Promise<Page<CalendarEntry>> {
  const window = windowOf(range.from, range.to, reader.zone)
  const { rows, page } = await listOccurrences(q, reader, window, asked)
  return { rows: rows.map((m) => toEntry(m, reader.zone)), page }
}

/** The same of all the meetings that the person takes part in, in time order. */
export async function entriesOf(
  q: Queryable,
  reader: Reader,
  userId: UserId,
  range: { from: string; to: string },
): Promise<CalendarEntry[]> {
  const window = windowOf(range.from, range.to, reader.zone)
  const series = await hydrate(q, reader, await selectSeries(q, reader.workspaceId, window))
  return series
    .filter(takesPart(userId))
    .flatMap((s) => expand(s, window))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((m) => toEntry(m, reader.zone))
}

/** How many occurrences began in a window, cancelled ones not: the review's "Meetings held". */
export async function occurrencesBegun(
  q: Queryable,
  whose: Whose,
  window: Window,
  /** Only those that this person takes part in. */
  userId?: UserId,
): Promise<number> {
  const series = await hydrate(q, whose, await selectSeries(q, whose.workspaceId, window))
  return (userId ? series.filter(takesPart(userId)) : series)
    .flatMap((s) => expand(s, window))
    .filter((o) => o.startsAt >= window.from && o.startsAt < window.to).length
}

/** Which of these meetings are for the whole team; one that is deleted is not in the answer. */
export async function wholeTeamOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly MeetingId[],
): Promise<{ id: MeetingId; wholeTeam: boolean }[]> {
  return q
    .select({ id: meetings.id, wholeTeam: meetings.wholeTeam })
    .from(meetings)
    .where(within(scoped(meetings, workspaceId), sql`${meetings.id} = ${anyOf(ids)}`))
}
