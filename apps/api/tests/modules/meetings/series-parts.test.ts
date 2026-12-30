import type {
  MeetingListResponse,
  MeetingOccurrence,
  MeetingSeries,
  RelationsResponse,
  ResourceResponse,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { endSplitSeries } from '../../../src/modules/meetings'
import { createMeeting, createProject, createTask } from '../../helpers/builders'
import { type Harness, setupWith, web } from '../../helpers/harness'

/**
 * "This one and every one after" keeps the past as it was by making a second series. To the
 * person it is still one: each part shows the earlier and later meetings, tasks and links.
 */

const cleanups: (() => Promise<void>)[] = []
const NOW = new Date('2026-12-16T12:00:00Z')
const setup = () => setupWith(cleanups, 'p@example.com', { clock: () => NOW })
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const call = (
  ctx: Harness,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'GET',
  url: string,
  payload?: object,
) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: web(ctx),
    ...(payload ? { payload } : {}),
  })

const send = async <T = unknown>(
  ctx: Harness,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'GET',
  url: string,
  payload?: object,
): Promise<T> => {
  const res = await call(ctx, method, url, payload)
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300)
  return (res.body ? res.json() : null) as T
}

// December 7th 2026 is a Monday.
const weekly = (ctx: Harness) =>
  createMeeting(ctx, {
    title: 'Weekly review',
    startsLocal: '2026-12-07T08:30',
    timeZone: 'Europe/London',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })

/** A new time from `from` on, which is what makes the second series. */
const split = (ctx: Harness, id: string, from: string, time = '09:15') =>
  send<MeetingOccurrence>(ctx, 'POST', `/meetings/${id}/successors`, {
    from,
    startsLocal: `${from.slice(0, 10)}T${time}`,
  })

const partsOf = async (ctx: Harness, id: string) =>
  (await send<MeetingSeries>(ctx, 'GET', `/meetings/${id}`)).parts

const dates = async (ctx: Harness, id: string, whole = true) => {
  const res = await send<{ occurrences: MeetingOccurrence[] }>(
    ctx,
    'GET',
    `/meetings/${id}/occurrences?from=2026-12-01&to=2027-01-05${whole ? '&parts=all' : ''}`,
  )
  return res.occurrences.map((o) => `${o.startsLocal}`)
}

const link = (ctx: Harness, meeting: string, task: string, note?: string) =>
  call(ctx, 'POST', '/relations', {
    from: { type: 'meeting', id: meeting },
    to: { type: 'task', id: task },
    ...(note ? { note } : {}),
  })

const linked = async (ctx: Harness, type: string, id: string) =>
  (await send<RelationsResponse>(ctx, 'GET', `/relations?type=${type}&id=${id}`)).groups.flatMap(
    (g) => g.items,
  )

const resources = async (ctx: Harness, meeting: string) =>
  (
    await send<{ resources: ResourceResponse[] }>(
      ctx,
      'GET',
      `/resources?type=meeting&id=${meeting}`,
    )
  ).resources

const addResource = (ctx: Harness, meeting: string, url: string) =>
  call(ctx, 'POST', '/resources', { owner: { type: 'meeting', id: meeting }, url })

/** A series with a task and a link, split at December 21st, and both parts' ids. */
async function splitSeries(ctx: Harness) {
  const first = await weekly(ctx)
  const project = await createProject(ctx)
  const task = await createTask(ctx, project, 'Send the references')
  await link(ctx, first.meetingId, task, 'for the review')
  await addResource(ctx, first.meetingId, 'https://example.com/agenda')
  const later = await split(ctx, first.meetingId, '2026-12-21T08:30')
  return { old: first.meetingId, later: later.meetingId, project, task }
}

describe('a series that began more than a year ago', () => {
  it('gives every meeting of its parts up to a day, and a year of one part otherwise', async () => {
    const ctx = await setup()
    const made = await createMeeting(ctx, {
      title: 'Old course',
      startsLocal: '2020-01-06T10:00',
      timeZone: 'Europe/London',
      rrule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20200201T235959Z',
    })
    const upTo = async (query: string) =>
      (
        await send<{ occurrences: MeetingOccurrence[] }>(
          ctx,
          'GET',
          `/meetings/${made.meetingId}/occurrences?to=2026-12-17&order=desc${query}`,
        )
      ).occurrences.map((o) => o.startsLocal.slice(0, 10))
    expect(await upTo('&parts=all')).toEqual([
      '2020-01-27',
      '2020-01-20',
      '2020-01-13',
      '2020-01-06',
    ])
    expect(await upTo('')).toEqual([])
  })
})

describe('a series changed from one date on', () => {
  it('lists the meetings of every part from either of them, and names the parts', async () => {
    const ctx = await setup()
    const { old, later } = await splitSeries(ctx)
    const all = [
      '2026-12-07T08:30',
      '2026-12-14T08:30',
      '2026-12-21T09:15',
      '2026-12-28T09:15',
      '2027-01-04T09:15',
    ]
    expect(await dates(ctx, later)).toEqual(all)
    expect(await dates(ctx, old)).toEqual(all)
    // Unasked, one part is still only itself: what is edited and deleted is that.
    expect(await dates(ctx, old, false)).toEqual(all.slice(0, 2))
    expect(await partsOf(ctx, later)).toEqual([old, later])
    expect(await partsOf(ctx, old)).toEqual([old, later])
  })

  it('shows the tasks and links of each part on the other', async () => {
    const ctx = await setup()
    const { old, later, task } = await splitSeries(ctx)
    expect((await linked(ctx, 'meeting', later)).map((i) => [i.id, i.note])).toEqual([
      [task, 'for the review'],
    ])
    expect((await resources(ctx, later)).map((r) => r.url)).toEqual(['https://example.com/agenda'])

    await addResource(ctx, later, 'https://example.com/minutes')
    expect((await resources(ctx, old)).map((r) => r.url)).toEqual([
      'https://example.com/agenda',
      'https://example.com/minutes',
    ])
  })

  it('takes a task or link already on another part as there already', async () => {
    const ctx = await setup()
    const { old, later, task } = await splitSeries(ctx)
    expect((await link(ctx, later, task)).statusCode).toBe(200)
    expect(await linked(ctx, 'meeting', old)).toHaveLength(1)
    expect((await linked(ctx, 'task', task)).map((i) => i.id)).toEqual([old])
    expect((await addResource(ctx, later, 'https://example.com/agenda')).statusCode).toBe(200)
    expect(await resources(ctx, later)).toHaveLength(1)
    // Nor is another part offered as a thing to link the series to.
    const found = await send<{ candidates: { id: string }[] }>(
      ctx,
      'GET',
      `/links?view=candidates&type=meeting&id=${later}&q=Weekly`,
    )
    expect(found.candidates.map((c) => c.id)).not.toContain(old)
  })

  it('unlinks a task from the whole series, whichever part it is on', async () => {
    const ctx = await setup()
    const { old, later } = await splitSeries(ctx)
    const [row] = await linked(ctx, 'meeting', later)
    await send(ctx, 'DELETE', `/relations/${row!.relationId}`)
    expect(await linked(ctx, 'meeting', old)).toEqual([])
    expect(await linked(ctx, 'meeting', later)).toEqual([])
  })

  it('lets a link be moved before one of an earlier part', async () => {
    const ctx = await setup()
    const { old, later } = await splitSeries(ctx)
    await addResource(ctx, later, 'https://example.com/minutes')
    const [first, second] = await resources(ctx, later)
    await send(ctx, 'PATCH', `/resources/${second!.id}`, { beforeId: first!.id })
    expect((await resources(ctx, old)).map((r) => r.url)).toEqual([
      'https://example.com/minutes',
      'https://example.com/agenda',
    ])
  })

  it('stays one through a second change, and when a part of it is deleted', async () => {
    const ctx = await setup()
    const { old, later, task } = await splitSeries(ctx)
    const last = (await split(ctx, later, '2027-01-04T09:15', '10:00')).meetingId
    expect(await partsOf(ctx, old)).toEqual([old, later, last])
    await addResource(ctx, last, 'https://example.com/minutes')

    // The middle part goes: the two left are still one.
    await send(ctx, 'DELETE', `/meetings/${later}`)
    expect(await partsOf(ctx, old)).toEqual([old, last])
    expect(await dates(ctx, last)).toEqual([
      '2026-12-07T08:30',
      '2026-12-14T08:30',
      '2027-01-04T10:00',
    ])

    // The part with a link of its own goes: the link and the task stay with what is left.
    await send(ctx, 'DELETE', `/meetings/${last}`)
    expect(await partsOf(ctx, old)).toEqual([old])
    expect((await resources(ctx, old)).map((r) => r.url)).toEqual([
      'https://example.com/agenda',
      'https://example.com/minutes',
    ])
    expect((await linked(ctx, 'meeting', old)).map((i) => i.id)).toEqual([task])
  })

  it('keeps what the first part held when the first part is the one deleted', async () => {
    const ctx = await setup()
    const { old, later, task } = await splitSeries(ctx)
    await send(ctx, 'PUT', `/reminders/meeting/${old}`, { onDay: '2099-01-01' })
    const reminder = async () =>
      (await send<{ reminder: unknown }>(ctx, 'GET', `/reminders/meeting/${later}`)).reminder
    expect(await reminder()).toMatchObject({ onDay: '2099-01-01', object: { id: old } })
    await send(ctx, 'DELETE', `/meetings/${old}`)
    expect(await reminder()).toMatchObject({ onDay: '2099-01-01', object: { id: later } })
    expect(await partsOf(ctx, later)).toEqual([later])
    expect((await resources(ctx, later)).map((r) => r.url)).toEqual(['https://example.com/agenda'])
    expect((await linked(ctx, 'meeting', later)).map((i) => i.id)).toEqual([task])
  })

  it('is one row in the list of all meetings', async () => {
    const ctx = await setup()
    const { later } = await splitSeries(ctx)
    const list = await send<MeetingListResponse>(ctx, 'GET', '/meetings?view=all')
    expect(list.meetings.map((m) => [m.meetingId, m.part, m.lastHeld?.recurrenceId])).toEqual([
      [later, 'coming', '2026-12-14T08:30'],
    ])
    expect([list.total, list.all, list.coming, list.past]).toEqual([1, 1, 1, 0])
  })

  it('ends the earlier part on the day of its last meeting', async () => {
    const ctx = await setup()
    const { old } = await splitSeries(ctx)
    const series = await send<MeetingSeries>(ctx, 'GET', `/meetings/${old}`)
    expect(series.rrule).toBe('FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214T083000Z')
  })

  it('keeps the name and date of a note whose meeting is deleted', async () => {
    const ctx = await setup()
    const first = await weekly(ctx)
    await send(ctx, 'POST', '/notes', {
      body: '# Progress',
      anchor: { type: 'meeting', id: first.meetingId, occurrenceId: '2026-12-07T08:30' },
    })
    await send(ctx, 'DELETE', `/meetings/${first.meetingId}`)
    const found = await send<{ candidates: { title: string }[] }>(
      ctx,
      'GET',
      '/links?view=candidates&kinds=note&q=Progress',
    )
    expect(found.candidates.map((c) => c.title)).toEqual(['Progress, Dec 7'])
  })

  it('ends the later parts too when the series is ended from an earlier one', async () => {
    const ctx = await setup()
    const { old, later } = await splitSeries(ctx)
    await send(ctx, 'DELETE', `/meetings/${old}/occurrences?from=2026-12-14T08:30&held=1`)
    expect(await dates(ctx, old)).toEqual(['2026-12-07T08:30'])
    expect((await call(ctx, 'GET', `/meetings/${later}`)).statusCode).toBe(404)
    expect((await resources(ctx, old)).map((r) => r.url)).toEqual(['https://example.com/agenda'])
  })

  it('deletes every part when the whole series is asked for', async () => {
    const ctx = await setup()
    const { old, later, task } = await splitSeries(ctx)
    await send(ctx, 'DELETE', `/meetings/${later}?parts=all`)
    for (const id of [old, later]) {
      expect((await call(ctx, 'GET', `/meetings/${id}`)).statusCode).toBe(404)
    }
    expect(await linked(ctx, 'task', task)).toEqual([])
  })

  it('counts the dates of earlier parts before the one a row shows', async () => {
    const ctx = await setup()
    await splitSeries(ctx)
    const { meetings } = await send<MeetingListResponse>(ctx, 'GET', '/meetings?view=all')
    // Dec 7 and 14 were of the part before the change.
    expect(meetings.map((m) => [m.earlier, m.unwritten])).toEqual([[2, 2]])
  })

  it('ends a series split by an earlier version at its last meeting too', async () => {
    const ctx = await setup()
    const { old } = await splitSeries(ctx)
    // As 0.34.6 left it: a minute before the split.
    await ctx.db.execute(sql`
      update meetings set rrule = 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261221T082900Z' where id = ${old}`)
    expect(await endSplitSeries(ctx.db)).toBe(1)
    expect((await send<MeetingSeries>(ctx, 'GET', `/meetings/${old}`)).rrule).toBe(
      'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261214T083000Z',
    )
    expect(await endSplitSeries(ctx.db)).toBe(0)
  })
})
