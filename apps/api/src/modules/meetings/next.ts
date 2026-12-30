import type { MeetingId, NextAbout, ObjectType, WorkspaceId } from '@ctws/contracts'
import { and, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import type { Coming, Exchange, NextAt, Whom } from '../../shell/links'
import { occurrencesIn } from './occurrences'
import { meetingExceptions, meetings } from './tables'
import { heldOn, type Tenure } from './tenure'

const DAY_MS = 24 * 60 * 60 * 1000

/** How far ahead a series' rule is walked for its next occurrence. */
const AHEAD_MS = 366 * DAY_MS

const uuids = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

/**
 * The next meeting about each task or organisation: the soonest occurrence not yet over
 * of a series related to it outright, wherever it is filed, or, for an organisation, of a series
 * filed under the project asked from, held while an attendee had a role there (as its timeline
 * counts them).
 */
export async function nextMeetingAbout(
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly { type: ObjectType; id: string }[],
  { now, projectId }: NextAt,
): Promise<Map<string, NextAbout>> {
  const out = new Map<string, NextAbout>()
  const ids = [
    ...new Set(
      about.filter((a) => a.type === 'task' || a.type === 'organisation').map((a) => a.id),
    ),
  ]
  if (ids.length === 0) return out
  const organisations = about.filter((a) => a.type === 'organisation').map((a) => a.id)

  const related = rowsOf(
    await q.execute(sql`
      select x.from_id::text as "meetingId", x.to_id::text as "subjectId" from relations x
      where x.workspace_id = ${workspaceId} and x.from_type = 'meeting'
        and x.to_type in ('task', 'organisation') and x.to_id in (${uuids(ids)})
      union
      select x.to_id::text, x.from_id::text from relations x
      where x.workspace_id = ${workspaceId} and x.to_type = 'meeting'
        and x.from_type in ('task', 'organisation') and x.from_id in (${uuids(ids)})`),
    z.object({ meetingId: z.string(), subjectId: z.string() }),
  )
  const attended =
    organisations.length === 0
      ? []
      : rowsOf(
          await q.execute(sql`
            select a.meeting_id::text as "meetingId", r.organisation_id::text as "subjectId",
                   r.person_id::text as "personId", r.from_month::text as "from",
                   r.to_month::text as "to"
            from meeting_attendees a join person_roles r on r.person_id = a.person_id
            where r.workspace_id = ${workspaceId} and r.organisation_id in (${uuids(organisations)})`),
          z.object({
            meetingId: z.string(),
            subjectId: z.string(),
            personId: z.string(),
            from: z.string().nullable(),
            to: z.string().nullable(),
          }),
        )
  const seriesIds = [...new Set([...related, ...attended].map((r) => r.meetingId as MeetingId))]
  if (seriesIds.length === 0) return out

  const [series, exceptions] = await Promise.all([
    q
      .select()
      .from(meetings)
      .where(
        within(
          scoped(meetings, workspaceId),
          and(
            inArray(meetings.id, seriesIds),
            or(isNull(meetings.lastEndsAt), gt(meetings.lastEndsAt, now)),
          ),
        ),
      ),
    q.select().from(meetingExceptions).where(inArray(meetingExceptions.meetingId, seriesIds)),
  ])

  const offer = (subjectId: string, s: (typeof series)[number], startsAt: Date) => {
    const held = out.get(subjectId)?.meeting
    if (held && held.startsAt <= startsAt.toISOString()) return
    out.set(subjectId, { meeting: { id: s.id, title: s.title, startsAt: startsAt.toISOString() } })
  }
  for (const s of series) {
    const coming = occurrencesIn(
      s,
      exceptions.filter((e) => e.meetingId === s.id),
      {
        from: now,
        to: new Date(Math.max(now.getTime() + AHEAD_MS, s.firstStartsAt.getTime() + DAY_MS)),
      },
    )
    if (coming.length === 0) continue
    for (const r of related.filter((r) => r.meetingId === s.id)) {
      offer(r.subjectId, s, coming[0]!.startsAt)
    }
    // Through its people: only a series of this project, and the occurrences one of them held a
    // role there on.
    if (s.projectId !== projectId) continue
    const tenures = new Map<string, Tenure[]>()
    for (const a of attended.filter((a) => a.meetingId === s.id)) {
      tenures.set(a.subjectId, [...(tenures.get(a.subjectId) ?? []), a])
    }
    for (const [subjectId, held] of tenures) {
      const o = coming.find((o) => held.some((t) => heldOn(t, o.startsLocal.slice(0, 10))))
      if (o) offer(subjectId, s, o.startsAt)
    }
  }
  return out
}

/**
 * A series' rule is walked back from now in stretches, for the last occurrence with someone: a
 * short one first, which holds one for any series still running, then long ones to its start. Each
 * is short of the most one walk returns, even for a daily series.
 */
const FIRST_BACK_MS = 62 * DAY_MS
const BACK_MS = 3 * 366 * DAY_MS
/** Forward the same way: a month holds one of nearly any series, the rest of the year the others. */
const FIRST_AHEAD_MS = 31 * DAY_MS

type Series = typeof meetings.$inferSelect

/** Each series' own exceptions, by its id. */
function bySeriesId<E extends { meetingId: string }>(exceptions: readonly E[]): Map<string, E[]> {
  const out = new Map<string, E[]>()
  for (const e of exceptions) {
    const own = out.get(e.meetingId)
    if (own) own.push(e)
    else out.set(e.meetingId, [e])
  }
  return out
}

type InSeries = Map<string, { from: string | null; to: string | null }[]>

/**
 * The series each of these people or organisations is in, and in which months: by attending, an
 * organisation through whoever had a role there, or by being related to it outright.
 */
async function seriesWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly string[],
  whom: Whom,
): Promise<Map<string, InSeries>> {
  const attended =
    whom.type === 'person'
      ? sql`
        select a.meeting_id::text as "meetingId", a.person_id::text as "subjectId",
               null as "from", null as "to"
        from meeting_attendees a where a.person_id in (${uuids(about)})`
      : sql`
        select a.meeting_id::text as "meetingId", r.organisation_id::text as "subjectId",
               r.from_month::text as "from", r.to_month::text as "to"
        from person_roles r join meeting_attendees a on a.person_id = r.person_id
        where r.workspace_id = ${workspaceId} and r.organisation_id in (${uuids(about)})`
  const pairs = rowsOf(
    await q.execute(sql`
      ${attended}
      union
      select x.from_id::text, x.to_id::text, null, null from relations x
      where x.workspace_id = ${workspaceId} and x.from_type = 'meeting'
        and x.to_type = ${whom.type} and x.to_id in (${uuids(about)})
      union
      select x.to_id::text, x.from_id::text, null, null from relations x
      where x.workspace_id = ${workspaceId} and x.to_type = 'meeting'
        and x.from_type = ${whom.type} and x.from_id in (${uuids(about)})`),
    z.object({
      meetingId: z.string(),
      subjectId: z.string(),
      from: z.string().nullable(),
      to: z.string().nullable(),
    }),
  )
  // Of each series, who is in it and in which months: no month, no bound.
  const bySeries = new Map<string, InSeries>()
  for (const p of pairs) {
    const inIt = bySeries.get(p.meetingId) ?? new Map()
    inIt.set(p.subjectId, [...(inIt.get(p.subjectId) ?? []), p])
    bySeries.set(p.meetingId, inIt)
  }
  return bySeries
}

/**
 * The last meeting with each of these people or organisations: the latest occurrence started by
 * `now`, not cancelled, of a series they attend, or of one related to them outright. An
 * organisation attends through whoever had a role there on that day.
 */
export async function lastMeetingWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly string[],
  now: Date,
  whom: Whom,
): Promise<Map<string, Exchange>> {
  const out = new Map<string, Exchange>()
  if (about.length === 0) return out
  const bySeries = await seriesWith(q, workspaceId, about, whom)
  const ids = [...bySeries.keys()] as MeetingId[]
  if (ids.length === 0) return out
  const [series, exceptions] = await Promise.all([
    q
      .select()
      .from(meetings)
      .where(
        within(
          scoped(meetings, workspaceId),
          and(inArray(meetings.id, ids), lte(meetings.firstStartsAt, now)),
        ),
      ),
    q.select().from(meetingExceptions).where(inArray(meetingExceptions.meetingId, ids)),
  ])
  // The one that can hold the latest first: once that is known, older series are not walked.
  const until = (s: Pick<Series, 'lastEndsAt'>) =>
    Math.min(now.getTime(), s.lastEndsAt?.getTime() ?? Infinity)
  const changed = bySeriesId(exceptions)
  for (const s of series.toSorted((a, b) => until(b) - until(a))) {
    const own = changed.get(s.id) ?? []
    const open = new Map(
      [...bySeries.get(s.id)!].filter(([id]) => {
        const known = out.get(id)
        return !known || Date.parse(known.at) < until(s)
      }),
    )
    let to = now
    for (let back = FIRST_BACK_MS; open.size > 0; back = BACK_MS) {
      const from = new Date(Math.max(s.firstStartsAt.getTime(), to.getTime() - back))
      const held = occurrencesIn(s, own, { from, to })
        .filter((o) => o.startsAt <= now)
        .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
      for (const o of held) {
        if (open.size === 0) break
        const day = o.startsLocal.slice(0, 10)
        for (const [id, tenures] of open) {
          if (!tenures.some((t) => heldOn(t, day))) continue
          open.delete(id)
          const at = o.startsAt.toISOString()
          const known = out.get(id)
          if (!known || known.at < at) {
            const of = { type: 'meeting' as const, id: s.id, recurrenceId: o.recurrenceId }
            out.set(id, { kind: 'meeting', at, of })
          }
        }
      }
      if (from <= s.firstStartsAt) break
      to = from
    }
  }
  return out
}

/**
 * The next meeting with each of these people or organisations: the soonest occurrence to begin
 * after `now`, by the rule of `lastMeetingWith`.
 */
export async function comingMeetingWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly string[],
  now: Date,
  whom: Whom,
): Promise<Map<string, Coming>> {
  const out = new Map<string, Coming>()
  if (about.length === 0) return out
  const bySeries = await seriesWith(q, workspaceId, about, whom)
  const ids = [...bySeries.keys()] as MeetingId[]
  if (ids.length === 0) return out
  const [series, exceptions] = await Promise.all([
    q
      .select()
      .from(meetings)
      .where(
        within(
          scoped(meetings, workspaceId),
          and(
            inArray(meetings.id, ids),
            or(isNull(meetings.lastEndsAt), gt(meetings.lastEndsAt, now)),
          ),
        ),
      ),
    q.select().from(meetingExceptions).where(inArray(meetingExceptions.meetingId, ids)),
  ])
  // The one that can begin soonest first: once that is known, later series are not walked.
  const since = (s: Pick<Series, 'firstStartsAt'>) =>
    Math.max(now.getTime(), s.firstStartsAt.getTime())
  const changed = bySeriesId(exceptions)
  for (const s of series.toSorted((a, b) => since(a) - since(b))) {
    const open = new Map(
      [...bySeries.get(s.id)!].filter(([id]) => {
        const known = out.get(id)
        return !known || known.startsAt.getTime() > since(s)
      }),
    )
    let from = new Date(Math.max(now.getTime(), since(s) - DAY_MS))
    const end = from.getTime() + AHEAD_MS
    for (let ahead = FIRST_AHEAD_MS; open.size > 0 && from.getTime() < end; ahead = AHEAD_MS) {
      const to = new Date(Math.min(from.getTime() + ahead, end))
      const coming = occurrencesIn(s, changed.get(s.id) ?? [], { from, to })
        .filter((o) => o.startsAt > now)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      for (const [id, tenures] of open) {
        const o = coming.find((c) => tenures.some((t) => heldOn(t, c.startsLocal.slice(0, 10))))
        if (!o) continue
        open.delete(id)
        const known = out.get(id)
        if (known && known.startsAt <= o.startsAt) continue
        const { recurrenceId, startsAt } = o
        out.set(id, { meetingId: s.id, recurrenceId, title: s.title, startsAt })
      }
      from = to
    }
  }
  return out
}
