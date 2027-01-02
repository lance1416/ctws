import {
  DAY_MS,
  type MeetingListQuery,
  type MeetingListResponse,
  type MeetingListRow,
  type WorkspaceId,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { pageOf, type PageAsked, spanOf } from '../../platform/db/page'
import { rowsOf } from '../../platform/db/raw'
import type { Reader } from '../../platform/db/scope'
import { groupBy } from '../../platform/values'
import { localOf } from '../../platform/zone'
import { toOccurrenceResponse } from './mapper'
import { wholes } from './parts'
import { allSeries, expand, type OccurrenceRow, type SeriesRow } from './queries'

/** How far ahead a rule with no end is walked for its next occurrence. */
const AHEAD_MS = 1500 * DAY_MS

/** A walk of a rule stops at a count, so a long daily series is read a stretch at a time. */
const STRETCH_MS = 1500 * DAY_MS

/** Every occurrence of a series, from its first to its last or far enough ahead, in time order. */
function wholeSeries(series: SeriesRow, now: Date): OccurrenceRow[] {
  // One with no end that starts further ahead still has its first occurrences.
  const end =
    Math.max(
      series.lastEndsAt?.getTime() ?? 0,
      now.getTime() + AHEAD_MS,
      series.firstStartsAt.getTime() + STRETCH_MS,
    ) + DAY_MS
  const found = new Map<string, OccurrenceRow>()
  for (let from = series.firstStartsAt.getTime() - DAY_MS; from < end; from += STRETCH_MS) {
    const window = { from: new Date(from), to: new Date(Math.min(from + STRETCH_MS, end)) }
    for (const o of expand(series, window)) found.set(o.recurrenceId, o)
  }
  return [...found.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}

const writtenRow = z.object({ meetingId: z.string(), occurrenceId: z.string().nullable() })

/** Whether an occurrence has a note; a meeting held once also has the notes that name no day. */
async function notesWritten(q: Queryable, workspaceId: WorkspaceId) {
  const rows = rowsOf(
    await q.execute(sql`
      select anchor_id::text as "meetingId", occurrence_id as "occurrenceId" from notes
      where workspace_id = ${workspaceId} and anchor_type = 'meeting'`),
    writtenRow,
  )
  const written = new Set(rows.map((r) => `${r.meetingId}:${r.occurrenceId ?? ''}`))
  return (o: OccurrenceRow) =>
    written.has(`${o.meetingId}:${o.recurrenceId}`) ||
    (o.rrule === null && written.has(`${o.meetingId}:`))
}

/** The page's search: the title, the place, or the name of someone in it, case apart. */
function foundBy(series: SeriesRow, text: string): boolean {
  const wanted = text.toLowerCase()
  const { attendees, deletedAttendees, members } = series
  const people = [...attendees, ...deletedAttendees, ...(members?.people ?? [])].map((a) => a.name)
  return [series.title, series.location ?? '', ...people].some((s) =>
    s.toLowerCase().includes(wanted),
  )
}

const earliestFirst = (a: OccurrenceRow, b: OccurrenceRow) =>
  a.startsAt.getTime() - b.startsAt.getTime() ||
  a.title.localeCompare(b.title) ||
  a.meetingId.localeCompare(b.meetingId)

/**
 * Every meeting. Read whole and narrowed here: which occurrence a series shows, and which were
 * held with no note, come out of the rule, not of a column.
 */
export async function everyMeeting(
  q: Queryable,
  reader: Reader,
  asked: Omit<MeetingListQuery, 'view' | 'limit' | 'cursor'> & PageAsked,
  now: Date,
): Promise<MeetingListResponse> {
  const { workspaceId, zone: timezone } = reader
  const [series, written, wholeOf] = await Promise.all([
    allSeries(q, reader),
    notesWritten(q, workspaceId),
    wholes(q, workspaceId),
  ])
  const over = (o: OccurrenceRow) => o.endsAt.getTime() <= now.getTime()
  const parts = series.flatMap((s) => {
    const occurrences = wholeSeries(s, now)
    const next = occurrences.find((o) => !over(o))
    const held = occurrences.filter(over)
    const shown = next ?? held.at(-1)
    // Every occurrence cancelled: nothing to show.
    if (!shown) return []
    return [{ series: s, shown, next, held }]
  })

  // A series changed from a date on is one meeting here: it shows its next, of whichever part,
  // and was last held where any part last was.
  const read = [
    ...groupBy(
      parts,
      (p) => wholeOf(p.series.id),
      (p) => p,
    ).values(),
  ].map((of) => {
    const byStart = (a: OccurrenceRow | undefined, b: OccurrenceRow | undefined) =>
      a!.startsAt.getTime() - b!.startsAt.getTime()
    const next = of.flatMap((p) => p.next ?? []).sort(byStart)[0]
    const held = of.flatMap((p) => p.held).sort(byStart)
    const last = held.at(-1)
    const shown = next ?? last!
    return {
      series: of.find((p) => p.series.id === shown.meetingId)!.series,
      shown,
      next,
      last,
      held,
      unwritten: held.filter((o) => !written(o)),
    }
  })

  const text = asked.q
  const kept = read.filter(
    ({ series: s }) =>
      (!text || foundBy(s, text)) &&
      (!asked.projectId || s.projectId === asked.projectId) &&
      (!asked.with || s.attendees.some((a) => a.id === asked.with)),
  )

  const row = (
    m: (typeof read)[number],
    o: OccurrenceRow,
    part: MeetingListRow['part'],
    last?: OccurrenceRow,
  ): { at: OccurrenceRow; said: MeetingListRow } => ({
    at: o,
    said: {
      ...toOccurrenceResponse(o),
      part,
      lastHeld: last
        ? { recurrenceId: last.recurrenceId, startsAt: last.startsAt.toISOString() }
        : null,
      unwritten: m.unwritten.length,
      earlier: m.held.filter((h) => h.startsAt < o.startsAt).length,
    },
  })
  // With no notes asked, each meeting once, at this date of those without.
  const opens = (unwritten: OccurrenceRow[]) => unwritten.at(-1)
  const rows =
    asked.notes === 'none'
      ? kept
          .flatMap((m) => {
            const o = opens(m.unwritten)
            return o ? [row(m, o, 'past')] : []
          })
          .sort((a, b) => earliestFirst(b.at, a.at))
      : [
          ...kept
            .filter((m) => m.next)
            .sort((a, b) => earliestFirst(a.shown, b.shown))
            .map((m) => row(m, m.shown, 'coming', m.last)),
          ...kept
            .filter((m) => !m.next)
            .sort((a, b) => earliestFirst(b.shown, a.shown))
            .map((m) => row(m, m.shown, 'past')),
        ]

  const months = new Map<string, MeetingListResponse['months'][number]>()
  for (const { at, said } of rows) {
    const month = localOf(at.startsAt, timezone).slice(0, 7)
    const key = `${said.part}:${month}`
    const found = months.get(key)
    if (found) found.count += 1
    else months.set(key, { part: said.part, month, count: 1 })
  }
  const coming = rows.filter((r) => r.said.part === 'coming').length
  const { offset } = spanOf(asked)
  const { rows: page, page: info } = pageOf(rows.slice(offset, offset + asked.limit + 1), asked)
  return {
    meetings: page.map((r) => r.said),
    total: rows.length,
    all: read.length,
    coming,
    past: rows.length - coming,
    months: [...months.values()],
    counts: { noNotes: read.filter((m) => m.unwritten.length > 0).length },
    page: info,
  }
}
