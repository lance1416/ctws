import { DAY_MS, type MeetingId, type PersonId, type ProjectId } from '@ctws/contracts'
import { inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { DomainError } from '../../platform/errors'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import { anyOf } from '../../platform/db/sql'
import { groupBy } from '../../platform/values'
import {
  byField,
  byWayOf,
  type ConnectionFieldSource,
  type ConnectionSource,
  named,
} from '../../shell/connections'
import { wholes } from './parts'
import { expand, lockMeeting, type OccurrenceRow, seriesOf, type SeriesRow } from './queries'
import { updateSeries } from './service'
import { meetingAttendees, meetings } from './tables'

/** How far the next date of a rule is looked for: near first, since it nearly always is. */
const AHEAD = [60, 1500].map((days) => days * DAY_MS)
/** The last date of a rule that has none to come is looked for back from its end by as much. */
const BACK = [60, 1500, 6000].map((days) => days * DAY_MS)

/** The date a series shows: the next not over, else the last held; none when all are cancelled. */
function shownOf(series: SeriesRow, now: Date): { at: OccurrenceRow; upcoming: boolean } | null {
  const from = now.getTime()
  if (!series.lastEndsAt || series.lastEndsAt.getTime() > from) {
    for (const span of AHEAD) {
      const [next] = expand(series, {
        from: now,
        to: new Date(Math.max(from, series.firstStartsAt.getTime()) + span),
      })
      if (next) return { at: next, upcoming: true }
    }
  }
  const end = Math.min(series.lastEndsAt?.getTime() ?? from, from)
  for (const span of BACK) {
    const window = { from: new Date(end - span), to: new Date(end) }
    const last = expand(series, window).findLast((o) => o.endsAt.getTime() <= from)
    if (last) return { at: last, upcoming: false }
  }
  return null
}

/** The date a row shows; for a series with every date cancelled, the one it was to start with. */
function dateOf(series: SeriesRow, now: Date) {
  const shown = shownOf(series, now)
  const startsAt = shown?.at.startsAt ?? series.firstStartsAt
  return {
    startsAt,
    recurrenceId: shown?.at.recurrenceId ?? series.startsLocal,
    durationMinutes: shown?.at.durationMinutes ?? series.durationMinutes,
    upcoming: shown?.upcoming ?? false,
    cancelled: shown === null,
  }
}

const throughRow = z.object({
  id: z.string(),
  via: z.string(),
  title: z.string(),
  past: z.boolean(),
})

/** Through whoever attends it and worked there at some time while it was held. */
async function byAttendees(
  q: Queryable,
  workspaceId: Parameters<ConnectionSource['edges']>[1],
  type: 'meeting' | 'organisation',
  ids: readonly string[],
  timezone: string,
) {
  const [far, own] =
    type === 'meeting' ? [sql`r.organisation_id`, sql`m.id`] : [sql`m.id`, sql`r.organisation_id`]
  const rows = await q.execute(sql`
    select ${far}::text as id, h.id::text as via, h.name as title,
      bool_and(r.to_month is not null) as past
    from person_roles r
    join people h on h.id = r.person_id and h.deleted_at is null
    join meeting_attendees a on a.person_id = h.id
    join meetings m on m.id = a.meeting_id
    where ${scoped(meetings, workspaceId, 'm')} and r.workspace_id = ${workspaceId}
      and ${own} = ${anyOf(ids)}
      and (r.from_month is null or m.last_ends_at is null
        or m.last_ends_at >= r.from_month::timestamp at time zone ${timezone})
      and (r.to_month is null
        or m.first_starts_at < (r.to_month + interval '1 month') at time zone ${timezone})
    group by 1, h.id, h.name
    order by h.name, h.id`)
  return rowsOf(rows, throughRow).map((r) => ({
    type: type === 'meeting' ? ('organisation' as const) : ('meeting' as const),
    id: r.id,
    reason: byWayOf({ type: 'person', id: r.via, title: r.title }, { past: r.past }),
  }))
}

const inProject: ConnectionFieldSource = {
  field: 'project',
  holder: 'meeting',
  values: ['project'],
  one: true,
  connects: true,
  held: async (q, workspaceId, ids) =>
    (
      await q
        .select({ holder: meetings.id, value: meetings.projectId })
        .from(meetings)
        .where(within(scoped(meetings, workspaceId), inArray(meetings.id, [...ids] as MeetingId[])))
    ).flatMap(({ holder, value }) => (value ? [{ holder, value }] : [])),
  put: async (tx, { ctx }, holder, value) => {
    await updateSeries(tx, ctx, holder as MeetingId, { projectId: value.id as ProjectId })
  },
  take: async (tx, { ctx }, holder) => {
    await updateSeries(tx, ctx, holder as MeetingId, { projectId: null })
    return {}
  },
}

/** As many as a meeting's own page puts in it. */
const MAX_ATTENDEES = 50

const attending: ConnectionFieldSource = {
  field: 'attending',
  holder: 'meeting',
  values: ['person'],
  one: false,
  connects: true,
  held: (q, workspaceId, ids) =>
    q
      .select({ holder: meetingAttendees.meetingId, value: meetingAttendees.personId })
      .from(meetingAttendees)
      .innerJoin(meetings, sql`${meetings.id} = ${meetingAttendees.meetingId}`)
      .where(within(scoped(meetings, workspaceId), inArray(meetings.id, [...ids] as MeetingId[]))),
  async put(tx, { ctx }, holder, value) {
    const { id, attendees } = await lockMeeting(tx, ctx.workspaceId, holder as MeetingId)
    if (attendees.length >= MAX_ATTENDEES) {
      throw new DomainError('unprocessable', {
        detail: `a meeting has at most ${MAX_ATTENDEES} people`,
      })
    }
    const attendeeIds = [...attendees.map((a) => a.id), value.id as PersonId]
    await updateSeries(tx, ctx, id, { attendeeIds })
  },
  async take(tx, { ctx }, holder, value) {
    const { id, attendees } = await lockMeeting(tx, ctx.workspaceId, holder as MeetingId)
    const attendeeIds = attendees.flatMap((a) => (a.id === value.id ? [] : [a.id]))
    await updateSeries(tx, ctx, id, { attendeeIds })
    return {}
  },
}

const edgeRow = z.object({
  id: z.string(),
  type: z.enum(['meeting', 'project', 'person']),
  field: z.enum(['project', 'attending']),
})

export const meetingConnections: ConnectionSource = {
  async edges(q, workspaceId, { type, ids }, { timezone }) {
    const live = scoped(meetings, workspaceId, 'm')
    const own = anyOf(ids)
    const queries: Partial<Record<typeof type, ReturnType<typeof sql>>> = {
      project: sql`select m.id::text as id, 'meeting' as type, 'project' as field
        from meetings m where ${live} and m.project_id = ${own}`,
      person: sql`select m.id::text as id, 'meeting' as type, 'attending' as field
        from meeting_attendees a join meetings m on m.id = a.meeting_id
        where ${live} and a.person_id = ${own}`,
      meeting: sql`
        select m.project_id::text as id, 'project' as type, 'project' as field
        from meetings m where ${live} and m.id = ${own} and m.project_id is not null
        union all
        select a.person_id::text, 'person', 'attending'
        from meeting_attendees a join meetings m on m.id = a.meeting_id
        where ${live} and m.id = ${own}`,
    }
    const asked = queries[type]
    return [
      ...(asked ? rowsOf(await q.execute(asked), edgeRow) : []).map((r) => ({
        type: r.type,
        id: r.id,
        reason: byField(r.field),
      })),
      ...(type === 'meeting' || type === 'organisation'
        ? await byAttendees(q, workspaceId, type, ids, timezone)
        : []),
    ]
  },

  // The part with the next date, else the one with the latest.
  async shownAs(q, workspaceId, ids, { now }) {
    const wholeOf = await wholes(q, workspaceId)
    const asked = new Set(ids.map((id) => wholeOf(id as MeetingId)))
    const all = await q
      .select({ id: meetings.id })
      .from(meetings)
      .where(scoped(meetings, workspaceId))
    const several = [
      ...groupBy(
        all.filter((m) => asked.has(wholeOf(m.id))),
        (m) => wholeOf(m.id),
        (m) => m.id,
      ).values(),
    ].filter((parts) => parts.length > 1)
    const read = await seriesOf(q, workspaceId, several.flat())
    const dates = new Map(read.map((s) => [s.id, dateOf(s, now)]))
    const shown = new Map<string, string>()
    for (const parts of several) {
      const [first] = parts.toSorted((a, b) => soonest(dates.get(a)!, dates.get(b)!))
      for (const id of parts) shown.set(id, first!)
    }
    return shown
  },

  async order(q, workspaceId, ids, { now }) {
    const read = await seriesOf(q, workspaceId, ids)
    return read
      .map((s) => ({ id: s.id, date: dateOf(s, now) }))
      .sort((a, b) => soonest(a.date, b.date) || a.id.localeCompare(b.id))
      .map((m) => m.id)
  },

  async rows(registry, q, workspaceId, ids, { now }) {
    const [things, read] = await Promise.all([
      named(registry, q, workspaceId, 'meeting', ids),
      seriesOf(q, workspaceId, ids),
    ])
    const byId = new Map(read.map((s) => [String(s.id), s]))
    return things.flatMap((t) => {
      const s = byId.get(t.id)
      if (!s) return []
      const { startsAt, recurrenceId, durationMinutes, upcoming } = dateOf(s, now)
      return [
        {
          ...t,
          projectId: s.projectId,
          projectName: s.projectName,
          at: startsAt.toISOString(),
          recurrenceId,
          upcoming,
          durationMinutes,
          location: s.location,
          rrule: s.rrule,
          attendees: s.attendees.map((a) => ({ id: a.id, name: a.name })),
        },
      ]
    })
  },
  fields: [inProject, attending],
}

type Dated = ReturnType<typeof dateOf>

/** Those to come first, the soonest of them first; then those held, the latest first. */
function soonest(a: Dated, b: Dated): number {
  if (a.upcoming !== b.upcoming) return a.upcoming ? -1 : 1
  if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1
  const by = a.startsAt.getTime() - b.startsAt.getTime()
  return a.upcoming ? by : -by
}
