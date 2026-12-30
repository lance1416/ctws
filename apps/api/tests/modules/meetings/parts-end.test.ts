import type { MeetingOccurrence, NoteResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { type Harness, setupWith, web } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
const call = (ctx: Harness, method: Method, url: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: web(ctx),
    ...(payload ? { payload } : {}),
  })
async function send<T>(ctx: Harness, method: Method, url: string, payload?: object): Promise<T> {
  const res = await call(ctx, method, url, payload)
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300)
  return (res.body ? res.json() : null) as T
}
const dates = async (ctx: Harness, id: string, whole = false) =>
  (
    await send<{ occurrences: MeetingOccurrence[] }>(
      ctx,
      'GET',
      `/meetings/${id}/occurrences?from=2026-12-01&to=2027-01-20${whole ? '&parts=all' : ''}`,
    )
  ).occurrences.map((o) => [o.recurrenceId, o.startsLocal, o.durationMinutes])
const days = async (ctx: Harness, id: string, whole = false) =>
  (await dates(ctx, id, whole)).map(([key]) => String(key).slice(0, 10))

/** Mondays at 8:30 from December 7th: the 14th on Tuesday, the 21st cancelled. */
async function setup() {
  let now = new Date('2026-12-01T12:00:00Z').getTime()
  const ctx = await setupWith(cleanups, undefined, { clock: () => new Date((now += 1000)) })
  const { meetingId: id } = await createMeeting(ctx, {
    title: 'Weekly review',
    startsLocal: '2026-12-07T08:30',
    timeZone: 'Europe/London',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })
  await send(ctx, 'PATCH', `/meetings/${id}/occurrences/2026-12-14T08:30`, {
    startsLocal: '2026-12-15T10:00',
    durationMinutes: 90,
  })
  await send(ctx, 'DELETE', `/meetings/${id}/occurrences/2026-12-21T08:30`)
  return { ctx, id }
}

describe('a new rule for a part of a series that a later part goes on from', () => {
  const split = async () => {
    const { ctx, id } = await setup()
    const later = await send<MeetingOccurrence>(ctx, 'POST', `/meetings/${id}/successors`, {
      from: '2027-01-04T08:30',
      title: 'New year review',
    })
    return { ctx, id, later: later.meetingId }
  }

  it('holds up to the later one, and never on beside it', async () => {
    for (const rrule of [
      'FREQ=DAILY',
      'FREQ=DAILY;UNTIL=20271231T235959Z',
      // The end it has, sent back with the new rule.
      'FREQ=DAILY;UNTIL=20261228T235959Z',
    ]) {
      const { ctx, id, later } = await split()
      await send(ctx, 'PATCH', `/meetings/${id}`, { rrule, at: '2026-12-28T08:30' })
      const own = await days(ctx, id)
      expect([own[0], own.at(-1)]).toEqual(['2026-12-07', '2027-01-03'])
      const all = await days(ctx, id, true)
      expect(all).toHaveLength(new Set(all).size)
      expect((await days(ctx, later))[0]).toBe('2027-01-04')
    }
  })

  it('stops at the day of the split, whenever the later one is held that day or after', async () => {
    for (const [startsLocal, rrule, last] of [
      ['2027-01-04T10:00', 'FREQ=WEEKLY;BYDAY=MO', '2026-12-28'],
      ['2027-01-06T08:30', 'FREQ=WEEKLY;BYDAY=MO', '2026-12-28'],
      ['2027-01-06T08:30', 'FREQ=DAILY', '2027-01-03'],
    ]) {
      const { ctx, id } = await setup()
      await send(ctx, 'POST', `/meetings/${id}/successors`, {
        from: '2027-01-04T08:30',
        startsLocal,
      })
      if (rrule !== 'FREQ=DAILY')
        await send(ctx, 'PATCH', `/meetings/${id}`, { rrule: 'FREQ=WEEKLY;BYDAY=MO,WE' })
      await send(ctx, 'PATCH', `/meetings/${id}`, { rrule })
      expect((await days(ctx, id)).at(-1)).toBe(last)
    }
  })

  it('stops at the first day of a later one moved to before the split', async () => {
    const { ctx, id, later } = await split()
    await send(ctx, 'PATCH', `/meetings/${later}`, {
      startsLocal: '2026-12-30T08:30',
      at: '2027-01-04T08:30',
    })
    await send(ctx, 'PATCH', `/meetings/${id}`, { rrule: 'FREQ=DAILY' })
    expect((await days(ctx, id)).at(-1)).toBe('2026-12-29')
  })

  it('stops there when it is moved by some days, and keeps its own end when it need not', async () => {
    const move = async (startsLocal: string) => {
      const { ctx, id } = await split()
      await send(ctx, 'PATCH', `/meetings/${id}`, { startsLocal, at: '2026-12-07T08:30' })
      return days(ctx, id)
    }
    const eightOn = await move('2026-12-15T08:30')
    // The one cancelled on its own is now the 29th's; the next would be on January 5th.
    expect([eightOn[0], eightOn.at(-1)]).toEqual(['2026-12-15', '2026-12-22'])
    expect((await move('2026-12-08T08:30')).at(-1)).toBe('2026-12-29')
    expect((await move('2026-12-07T11:00')).at(-1)).toBe('2026-12-28')
    // Past the split altogether, it is the one meeting it was put on.
    expect(await move('2027-01-12T08:30')).toEqual(['2027-01-12'])
  })

  it('holds up to it from one date on too, and is asked so before', async () => {
    const { ctx, id } = await split()
    const change = { rrule: 'FREQ=DAILY', from: '2026-12-28T08:30' }
    expect(await send(ctx, 'POST', `/meetings/${id}/lost`, change)).toEqual({
      moved: 0,
      cancelled: 0,
    })
    const middle = await send<MeetingOccurrence>(ctx, 'POST', `/meetings/${id}/successors`, change)
    const own = await days(ctx, middle.meetingId)
    expect([own[0], own.at(-1)]).toEqual(['2026-12-28', '2027-01-03'])
  })

  it('ends sooner on a day chosen before that', async () => {
    const { ctx, id } = await split()
    await send(ctx, 'PATCH', `/meetings/${id}`, { rrule: 'FREQ=DAILY;UNTIL=20261210T235959Z' })
    expect((await days(ctx, id)).at(-1)).toBe('2026-12-10')
  })

  it('keeps an end that was chosen for it, whatever rule it gets', async () => {
    const { ctx, id } = await split()
    const until = async (rule: string, day: string) => {
      await send(ctx, 'PATCH', `/meetings/${id}`, { rrule: `${rule};UNTIL=${day}T235959Z` })
      return (await days(ctx, id)).at(-1)
    }
    expect(await until('FREQ=WEEKLY;BYDAY=MO', '20261215')).toBe('2026-12-14')
    expect(await until('FREQ=WEEKLY;BYDAY=MO,WE', '20261215')).toBe('2026-12-14')
    expect(await until('FREQ=DAILY', '20261231')).toBe('2026-12-31')
  })

  it('stops at what was split off it, though that was split later and lies before', async () => {
    const { ctx, id, later } = await split()
    // The later part starts on December 15th now, and goes on in another from the 29th.
    await send(ctx, 'PATCH', `/meetings/${later}`, {
      startsLocal: '2026-12-15T08:30',
      at: '2027-01-04T08:30',
    })
    const { meetingId: last } = await send<MeetingOccurrence>(
      ctx,
      'POST',
      `/meetings/${later}/successors`,
      { from: '2026-12-29T08:30', title: 'Third' },
    )
    for (const part of [id, later, last])
      await send(ctx, 'PATCH', `/meetings/${part}`, { rrule: 'FREQ=DAILY' })
    const own = async (part: string) => {
      const held = await days(ctx, part)
      return [held[0], held.at(-1)]
    }
    expect(await own(id)).toEqual(['2026-12-07', '2026-12-14'])
    expect(await own(later)).toEqual(['2026-12-15', '2026-12-28'])
    expect(await own(last)).toEqual(['2026-12-29', '2027-01-20'])
  })
})

describe('a series whose earlier part already runs on beside the later one', () => {
  it('has each meeting once again after a new rule and the old one back, and keeps its notes', async () => {
    const { ctx, id } = await setup()
    await send(ctx, 'POST', `/meetings/${id}/successors`, {
      from: '2027-01-04T08:30',
      title: 'New year review',
    })
    await ctx.db.execute(sql`
      update meetings set rrule = 'FREQ=WEEKLY;BYDAY=MO', last_ends_at = null where id = ${id}`)
    const twice = await days(ctx, id, true)
    expect(twice.length).toBeGreaterThan(new Set(twice).size)
    const note = await send<NoteResponse>(ctx, 'POST', '/notes', {
      body: 'Said',
      anchor: { type: 'meeting', id, occurrenceId: '2027-01-04T08:30' },
    })
    for (const rrule of ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO'])
      await send(ctx, 'PATCH', `/meetings/${id}`, { rrule })
    const once = await days(ctx, id, true)
    expect(once).toHaveLength(new Set(once).size)
    expect((await days(ctx, id)).at(-1)).toBe('2026-12-28')
    // Its date is gone; it can still be read and written.
    const res = await call(ctx, 'PATCH', `/notes/${note.id}`, { body: 'Said more' })
    expect(res.statusCode, res.body).toBe(200)
    expect(await send<NoteResponse>(ctx, 'GET', `/notes/${note.id}`)).toMatchObject({
      body: 'Said more',
      anchor: { id, occurrenceId: '2027-01-04T08:30' },
    })
  })
})

describe('a note on a meeting', () => {
  it('stays, and can be written, once its date is moved, cancelled or gone', async () => {
    const { ctx, id } = await setup()
    const { id: note } = await send<NoteResponse>(ctx, 'POST', '/notes', {
      body: 'Said',
      anchor: { type: 'meeting', id, occurrenceId: '2026-12-28T08:30' },
    })
    const write = async (body: string) => {
      await send(ctx, 'PATCH', `/notes/${note}`, { body })
      expect(await send<NoteResponse>(ctx, 'GET', `/notes/${note}`)).toMatchObject({ body })
    }
    await send(ctx, 'PATCH', `/meetings/${id}/occurrences/2026-12-28T08:30`, {
      startsLocal: '2026-12-30T09:00',
    })
    await write('Moved')
    await send(ctx, 'DELETE', `/meetings/${id}/occurrences/2026-12-28T08:30`)
    await write('Cancelled')
    await send(ctx, 'PATCH', `/meetings/${id}`, { rrule: 'FREQ=MONTHLY;BYMONTHDAY=7' })
    await write('Gone')
    await send(ctx, 'POST', '/notes', {
      body: 'Later',
      anchor: { type: 'meeting', id, occurrenceId: '2026-12-21T08:30' },
    })
  })
})
