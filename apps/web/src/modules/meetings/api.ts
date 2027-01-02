import {
  api,
  type DeletedResponse,
  type CreateMeetingBody,
  idFrom,
  type LostBody,
  meetingId,
  type ProjectId,
  type MeetingListQuery,
  type MeetingOccurrence,
  type MeetingSeries,
  ruleEndDay,
  ruleEndingAt,
  type UpdateOccurrenceBody,
  type UpdateSeriesBody,
  type MeetingId,
  type NoteId,
  type NoteResponse,
  type WrittenFrom,
} from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { queryOptions, skipToken, type QueryKey } from '@tanstack/react-query'
import { ApiError, call, type CallOptions, everyPage } from '../../platform/http/api'
import { keepingReplaced } from '../../platform/http/replaced'
import { shortDay } from '../../platform/time/dates'
import type { Repeating } from '../../shell/contract'
import { listPages } from '../../shell/lists'

type DayRange = { from: string; to: string }

/**
 * Which occurrences a change to a repeating meeting reaches: this one, it and every later one, or
 * the whole series. Each is its own resource on the server.
 */
export type EditScope = 'one' | 'following' | 'all'

/** Each page is a page of series, in time order within itself; the pages are merged here. */
async function listMeetings(range: DayRange, signal: AbortSignal): Promise<MeetingOccurrence[]> {
  const pages = await everyPage(
    (cursor) => call(api.meetings.list, { query: { ...range, cursor } }, { signal }),
    signal,
  )
  return pages
    .flatMap((p) => p.meetings)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
}

/** This module's query keys. Every one starts with `'meetings'`, so `all` reaches each of them. */
export const meetingKeys = {
  all: ['meetings'] as const,
  list: (range: DayRange) => ['meetings', 'list', range.from, range.to] as const,
  occurrence: (meetingId: MeetingId | null, recurrenceId: string) =>
    ['meetings', 'one', meetingId, recurrenceId] as const,
  series: (meetingId: MeetingId | null, today: string) =>
    ['meetings', 'series', meetingId, today] as const,
  calendar: (range: DayRange) => ['meetings', 'calendar', range.from, range.to] as const,
  before: (meetingId: MeetingId, day: string) => ['meetings', 'before', meetingId, day] as const,
  end: (meetingId: MeetingId) => ['meetings', 'end', meetingId] as const,
  notes: (meetingId: MeetingId) => ['meetings', 'notes', meetingId] as const,
  note: (id: NoteId) => ['meetings', 'note', id] as const,
  /** Apart from `all`: a message changes these too, and nothing else of meetings. */
  contacts: ['meeting-contacts'] as const,
  wholeNotes: (meetingId: MeetingId) => ['meetings', 'notes', meetingId, 'whole'] as const,
}

/** The last message or meeting with each who attends, before this occurrence. */
export const contactsBeforeQuery = (m: Pick<MeetingOccurrence, 'meetingId' | 'recurrenceId'>) =>
  queryOptions({
    queryKey: [...meetingKeys.contacts, m.meetingId, m.recurrenceId],
    queryFn: async ({ signal }) => {
      const params = { id: m.meetingId, recurrenceId: m.recurrenceId }
      return (await call(api.meetings.contactsBefore, { params }, { signal })).contacts
    },
  })

/**
 * A series' occurrences before a day, the latest first, however far back the series goes: those
 * of every part of one changed from a date on, each with its own `meetingId`.
 */
export const earlierQuery = (meetingId: MeetingId, day: string) =>
  queryOptions({
    queryKey: meetingKeys.before(meetingId, day),
    queryFn: async ({ signal }) => {
      const pages = await everyPage(
        (cursor) =>
          call(
            api.meetings.occurrences,
            {
              params: { id: meetingId },
              query: { to: addDays(day, -1), order: 'desc', parts: 'all', cursor },
            },
            { signal },
          ),
        signal,
      )
      return pages.flatMap((p) => p.occurrences)
    },
  })

/**
 * Where a series ends as a whole, for a part of one changed from a date on: its last part's last
 * day, null for never. A part's own rule ends where the next one starts: `next` is that date, null
 * for the last part, whose end it is.
 */
export const seriesEndQuery = (meetingId: MeetingId) =>
  queryOptions({
    queryKey: meetingKeys.end(meetingId),
    queryFn: async ({ signal }) => {
      const read = (id: MeetingId) => call(api.meetings.series, { params: { id } }, { signal })
      const own = await read(meetingId)
      const [next, last] = await Promise.all(
        [own.parts[own.parts.indexOf(meetingId) + 1], own.parts.at(-1)].map((id) =>
          id && id !== meetingId ? read(id) : null,
        ),
      )
      const { rrule, startsLocal } = last ?? own
      return {
        day: rrule ? ruleEndDay(rrule) : startsLocal.slice(0, 10),
        next: next?.startsLocal.slice(0, 10) ?? null,
      }
    },
  })

async function notesOn(meetingId: MeetingId, signal: AbortSignal): Promise<NoteResponse[]> {
  const pages = await everyPage(
    (cursor) =>
      call(api.notes.list, { query: { anchor: `meeting:${meetingId}`, cursor } }, { signal }),
    signal,
  )
  return pages.flatMap((p) => p.notes)
}

/** The notes hung on a series, each on its occurrence: on this part of it alone. */
export const seriesNotesQuery = (meetingId: MeetingId) =>
  queryOptions({
    queryKey: meetingKeys.notes(meetingId),
    queryFn: ({ signal }) => notesOn(meetingId, signal),
  })

/** An occurrence's note that has left its list: deleted (404), or only hung elsewhere. */
export const stillThereQuery = (id: NoteId) =>
  queryOptions({
    queryKey: meetingKeys.note(id),
    queryFn: ({ signal }) => call(api.notes.get, { params: { id } }, { signal }),
    staleTime: 0,
  })

/** The notes of every part of the series. */
export const wholeNotesQuery = (meetingId: MeetingId) =>
  queryOptions({
    queryKey: meetingKeys.wholeNotes(meetingId),
    queryFn: async ({ signal }) => {
      const { parts } = await call(api.meetings.series, { params: { id: meetingId } }, { signal })
      return (await Promise.all(parts.map((id) => notesOn(id, signal)))).flat()
    },
  })

/** An occurrence's notes, written for the first time: hung on it. */
export function writeOccurrenceNote(
  meetingId: MeetingId,
  occurrenceId: string,
  { id, body, from }: { id: NoteId; body: string; from?: WrittenFrom },
  options?: CallOptions,
): Promise<NoteResponse> {
  return call(
    api.notes.create,
    { body: { id, body, from, anchor: { type: 'meeting', id: meetingId, occurrenceId } } },
    options,
  )
}

/** Takes back one occurrence cancelled from its More menu. */
export function restoreOccurrence(
  meetingId: MeetingId,
  recurrenceId: string,
): Promise<MeetingOccurrence> {
  return call(api.meetings.restoreOccurrence, { params: { id: meetingId, recurrenceId } })
}

type AllMeetings = Omit<MeetingListQuery, 'view' | 'cursor' | 'limit'>

/** Every meeting the search and the filters leave, a page at a time: coming, then past. */
export const meetingPagesQuery = (query: AllMeetings) =>
  listPages([...meetingKeys.all, 'pages', query], (page, signal) =>
    call(api.meetings.all, { query: { view: 'all', ...query, ...page } }, { signal }),
  )

/** A project's series with a date to come, each once. */
export const repeatingQuery = (project: ProjectId) => ({
  queryKey: [...meetingKeys.all, 'repeating', project] as QueryKey,
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Repeating[]> => {
    const pages = await everyPage(
      (cursor) =>
        call(api.meetings.all, { query: { view: 'all', projectId: project, cursor } }, { signal }),
      signal,
    )
    return pages
      .flatMap((p) => p.meetings)
      .flatMap((m) => {
        if (m.rrule === null || m.part !== 'coming') return []
        const every = everyWords(m.rrule)
        return {
          id: m.meetingId,
          title: m.title,
          every: every === 'Custom' ? null : every.charAt(0).toLowerCase() + every.slice(1),
          next: m.startsLocal.slice(0, 10),
          earlier: m.earlier,
        }
      })
  },
})

/**
 * Ends series: every date of theirs yet to start goes, whichever part of the series it is on, and
 * the ones already held stay.
 */
export async function endSeries(ids: readonly string[], now: Date): Promise<DeletedResponse[]> {
  const answers: DeletedResponse[] = []
  // The day before the clock's own: no zone's today is earlier.
  const from = addDays(now.toISOString().slice(0, 10), -1)
  for (const id of ids) {
    const { parts } = await call(api.meetings.series, { params: { id: idFrom(meetingId, id) } })
    for (const part of parts) {
      const { occurrences } = await call(api.meetings.occurrences, {
        params: { id: part },
        query: { from, limit: 10 },
      })
      const next = occurrences.find((o) => new Date(o.startsAt) > now)
      if (next) answers.push(await cancelMeeting(part, 'following', next.recurrenceId))
    }
  }
  return answers
}

/** How many meetings there are. */
export const meetingTotalQuery = () =>
  queryOptions({
    queryKey: [...meetingKeys.all, 'total'] as const,
    queryFn: async ({ signal }) =>
      (await call(api.meetings.all, { query: { view: 'all', limit: 1 } }, { signal })).all,
  })

/** The occurrences in a range of days, in time order. */
export const meetingsQuery = (range: DayRange) =>
  queryOptions({
    queryKey: meetingKeys.list(range),
    queryFn: ({ signal }) => listMeetings(range, signal),
  })

/**
 * One occurrence of a series, wherever it falls now -- an evening in Toronto is the next day
 * here, and one week can be moved to another day. Null when it is cancelled or gone. No series,
 * no request.
 */
export const occurrenceQuery = (meetingId: MeetingId | null, recurrenceId: string) =>
  queryOptions({
    queryKey: meetingKeys.occurrence(meetingId, recurrenceId),
    queryFn:
      meetingId === null
        ? skipToken
        : ({ signal }) => readOccurrence(meetingId, recurrenceId, signal),
  })

/**
 * Whether the occurrence was cancelled from its More menu, so it can still be taken back; false
 * when it is there, or gone for good.
 */
export const cancelledQuery = (meetingId: MeetingId | null, recurrenceId: string) =>
  queryOptions({
    queryKey: [...meetingKeys.occurrence(meetingId, recurrenceId), 'cancelled'] as const,
    queryFn:
      meetingId === null
        ? skipToken
        : async ({ signal }) => {
            try {
              await call(
                api.meetings.occurrence,
                { params: { id: meetingId, recurrenceId } },
                { signal },
              )
              return false
            } catch (e) {
              if (e instanceof ApiError && e.status === 404)
                return e.type === 'urn:ctws:problem:occurrence-cancelled'
              throw e
            }
          },
  })

/**
 * The meeting of a series that a change left at `startsLocal`: its name may be another now. Where
 * none is there, the one named `fallback`.
 */
export async function readMoved(
  id: MeetingId,
  startsLocal: string,
  fallback: string,
): Promise<MeetingOccurrence | null> {
  const day = startsLocal.slice(0, 10)
  // The window is of the reader's days, the meeting's clock may be in another zone.
  const { occurrences } = await call(api.meetings.occurrences, {
    params: { id },
    query: { from: addDays(day, -2), to: addDays(day, 2) },
  })
  return occurrences.find((o) => o.startsLocal === startsLocal) ?? readOccurrence(id, fallback)
}

/** Whether a series is still there, whatever became of one of its dates. */
export const existsQuery = (meetingId: MeetingId | null) =>
  queryOptions({
    queryKey: [...meetingKeys.all, 'exists', meetingId] as const,
    queryFn:
      meetingId === null
        ? skipToken
        : async ({ signal }) => {
            try {
              await call(api.meetings.series, { params: { id: meetingId } }, { signal })
              return true
            } catch (e) {
              if (e instanceof ApiError && e.status === 404) return false
              throw e
            }
          },
  })

/** One occurrence, or null when it is cancelled or gone. */
export async function readOccurrence(
  id: MeetingId,
  recurrenceId: string,
  signal?: AbortSignal,
): Promise<MeetingOccurrence | null> {
  try {
    return await call(api.meetings.occurrence, { params: { id, recurrenceId } }, { signal })
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
}

/**
 * A series' next occurrence within a year of `today`, else its latest one in the year before:
 * a link can name a meeting long over, and a one-off in the past is the commonest such link.
 * Further off than either year, a one-off still opens, and so does a series yet to start: their
 * first occurrence is then the only or the next one.
 */
export const seriesQuery = (meetingId: MeetingId | null, today: string) =>
  queryOptions({
    queryKey: meetingKeys.series(meetingId, today),
    queryFn:
      meetingId === null
        ? skipToken
        : async ({ signal }) =>
            (await nearestOccurrence(meetingId, { from: today, order: 'asc' }, signal)) ??
            (await nearestOccurrence(meetingId, { to: today, order: 'desc' }, signal)) ??
            farOccurrence(meetingId, today, signal),
  })

/** The first occurrence of a one-off, or of a series that starts after `today`; else null. */
async function farOccurrence(
  id: MeetingId,
  today: string,
  signal: AbortSignal,
): Promise<MeetingOccurrence | null> {
  let series: MeetingSeries
  try {
    series = await call(api.meetings.series, { params: { id } }, { signal })
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
  if (series.rrule !== null && series.startsLocal.slice(0, 10) <= today) return null
  return readOccurrence(id, series.startsLocal, signal)
}

/** A series' first occurrence from one end of a window, or null when it has none or is gone. */
async function nearestOccurrence(
  id: MeetingId,
  window: { from: string; order: 'asc' } | { to: string; order: 'desc' },
  signal: AbortSignal,
): Promise<MeetingOccurrence | null> {
  try {
    const { occurrences } = await call(
      api.meetings.occurrences,
      { params: { id }, query: { ...window, parts: 'all', limit: 1 } },
      { signal },
    )
    return occurrences[0] ?? null
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
}

/** Calendar entries; the day, the clock and the origin zone are all the server's. */
export const meetingCalendarQuery = (range: DayRange) =>
  queryOptions({
    queryKey: meetingKeys.calendar(range),
    queryFn: async ({ signal }) =>
      (
        await everyPage(
          (cursor) =>
            call(
              api.meetings.calendar,
              { query: { view: 'calendar', ...range, cursor } },
              { signal },
            ),
          signal,
        )
      ).flatMap((p) => p.entries),
  })

export function createMeeting(body: CreateMeetingBody): Promise<MeetingOccurrence> {
  return call(api.meetings.create, { body })
}

/** What an Undo in a team knows a series by, and one date of it. */
export const seriesKey = (id: MeetingId) => `meeting:${id}`
export const occurrenceKeyOf = (id: MeetingId, recurrenceId: string) =>
  `meeting:${id}:${recurrenceId}`

/** What the change is known by, to take it back; null where its fields say it all. */
type Known = { change: string | null }

export function patchSeries(
  id: MeetingId,
  body: UpdateSeriesBody,
  options?: CallOptions,
): Promise<MeetingSeries & Known> {
  const send = () => call(api.meetings.update, { params: { id }, body }, options)
  if (body.ifStill) return send()
  // A time sent is that of the date on the screen, and the series has its own.
  return keepingReplaced(seriesKey(id), body, send, ({ startsLocal, rrule }) => ({
    startsLocal,
    rrule,
  }))
}

/** Moves one occurrence or changes its length. */
export function patchOccurrence(
  id: MeetingId,
  recurrenceId: string,
  body: UpdateOccurrenceBody,
): Promise<MeetingOccurrence> {
  const send = () => call(api.meetings.updateOccurrence, { params: { id, recurrenceId }, body })
  return body.ifStill ? send() : keepingReplaced(occurrenceKeyOf(id, recurrenceId), body, send)
}

/** Changes a series from one occurrence on: a new series takes over there. */
export function continueSeries(
  id: MeetingId,
  from: string,
  body: UpdateSeriesBody,
): Promise<MeetingOccurrence & Known> {
  return keepingReplaced(seriesKey(id), body, () =>
    call(api.meetings.continueAs, { params: { id }, body: { from, ...body } }),
  )
}

/** Takes back `continueSeries`, by the series it made: the occurrence, as it was before. */
export const rejoinSeries = (id: MeetingId): Promise<MeetingOccurrence> =>
  call(api.meetings.rejoin, { params: { id } })

/** Takes back one change of when a whole series falls, with the dates of their own it lost. */
export const takeBackSeries = (id: MeetingId, change: string): Promise<MeetingSeries> =>
  call(api.meetings.takeBack, { params: { id }, body: { change } })

export const readSeries = (id: MeetingId): Promise<MeetingSeries> =>
  call(api.meetings.series, { params: { id } })

/** What a change to a series would take from the dates changed on their own, asked before it is made. */
export const lostQuery = (id: MeetingId, body: LostBody | null) =>
  queryOptions({
    queryKey: [...meetingKeys.all, 'lost', id, body],
    queryFn: body
      ? ({ signal }) => call(api.meetings.lost, { params: { id }, body }, { signal })
      : skipToken,
    // Another tab may have moved one since.
    gcTime: 0,
  })

/** Cancels the series, one occurrence, or every occurrence from one on. */
export function cancelMeeting(
  id: MeetingId,
  scope: EditScope,
  recurrenceId: string,
): Promise<DeletedResponse> {
  if (scope === 'one') return call(api.meetings.cancelOccurrence, { params: { id, recurrenceId } })
  if (scope === 'following') {
    return call(api.meetings.cancelFrom, { params: { id }, query: { from: recurrenceId } })
  }
  // With every part of a series changed from a date on.
  return call(api.meetings.cancel, { params: { id }, query: { parts: 'all' } })
}

/** Where a new meeting lands by default: a plausible working hour, for an hour. */
export const DEFAULT_HOUR = 10
export const DEFAULT_MINUTES = 60

/** A repeat the interface offers, as its RFC string; the column holds any valid `RRULE`. */
type RepeatChoice = { value: string | null; label: string }

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

/** The choices for a meeting starting on `startsLocal`, named after the day it falls on. */
/**
 * A rule the menu offers, moved to the day the meeting now starts on: the same kind of repeat
 * (weekly, every other week, monthly), named after the new day. Any other rule is kept as it is.
 */
export function followStart(rule: string | null, startsLocal: string): string | null {
  if (rule === null) return null
  const [, , weekly, everyOther, monthly] = repeatChoices(startsLocal).map((c) => c.value)
  if (/^FREQ=WEEKLY;BYDAY=[A-Z]{2}$/.test(rule)) return weekly ?? rule
  if (/^FREQ=WEEKLY;INTERVAL=2;BYDAY=[A-Z]{2}$/.test(rule)) return everyOther ?? rule
  if (/^FREQ=MONTHLY;BYMONTHDAY=\d+$/.test(rule)) return monthly ?? rule
  return rule
}

export function repeatChoices(startsLocal: string): RepeatChoice[] {
  const [date] = startsLocal.split('T') as [string]
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const at = new Date(Date.UTC(y, m - 1, d))
  const weekday = WEEKDAYS[at.getUTCDay()]!
  const name = WEEKDAY_NAMES[at.getUTCDay()]!
  return [
    { value: null, label: 'Does not repeat' },
    { value: 'FREQ=DAILY', label: 'Daily' },
    { value: `FREQ=WEEKLY;BYDAY=${weekday}`, label: `Weekly on ${name}` },
    { value: `FREQ=WEEKLY;INTERVAL=2;BYDAY=${weekday}`, label: `Every other ${name}` },
    { value: `FREQ=MONTHLY;BYMONTHDAY=${d}`, label: `Monthly on the ${ordinal(d)}` },
  ]
}

const DAY_NAME: Record<string, string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun',
}

const FREQ_NAME: Record<string, string> = {
  DAILY: 'day',
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
}

function ordinal(d: number): string {
  const teen = d % 100 >= 11 && d % 100 <= 13
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] ?? 'th')
  return `${d}${suffix}`
}

/** What a stored rule is called; one the menu does not offer is still said in words. */
export function repeatLabel(rule: string | null, startsLocal: string, today: string): string {
  if (!rule) return 'Does not repeat'
  // The ending is said separately, so a named rule is still recognised once it has one.
  const named = repeatChoices(startsLocal).find((c) => c.value === withUntil(rule, null))
  return `${named?.label ?? everyWords(rule)}${endingWords(rule, today)}`
}

/** How a series repeats, beside its day: "Every week, until Dec 31". */
export const seriesWords = (rule: string, today: string): string =>
  `${everyWords(rule)}${endingWords(rule, today)}`

function endingWords(rule: string, today: string): string {
  const ends = ruleEndDay(rule)
  return ends ? `, until ${shortDay(ends, today)}` : ''
}

/** How often a rule comes round, with no day and no end: "Every week". */
export function everyWords(rule: string): string {
  const freq = /FREQ=([A-Z]+)/i.exec(rule)?.[1]?.toUpperCase()
  const unit = freq ? FREQ_NAME[freq] : undefined
  if (!unit) return 'Custom'
  const every = Number(/INTERVAL=(\d+)/i.exec(rule)?.[1] ?? 1)
  // A weekly rule on several days names them: "Every week" for MO,TU,WE,TH,FR says nothing useful.
  const byDay = /BYDAY=([A-Z,]+)/i.exec(rule)?.[1]
  if (freq === 'WEEKLY' && byDay && byDay.includes(',')) {
    const named = byDay
      .split(',')
      .map((d) => DAY_NAME[d.trim().toUpperCase()])
      .filter(Boolean)
    if (named.length > 0)
      return `${every > 1 ? `Every ${every} weeks` : 'Weekly'} on ${named.join(', ')}`
  }
  return every > 1 ? `Every ${every} ${unit}s` : `Every ${unit}`
}

/** The same rule, ending on `day` (its last minute included), or never when `day` is null. */
export const withUntil = (rule: string, day: string | null): string =>
  ruleEndingAt(rule, day === null ? null : `${day}T23:59:59`)
