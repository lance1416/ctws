import { randomUUID } from 'node:crypto'
import type { MeetingOccurrence, NoteResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { type Harness, setupWith, web } from '../../helpers/harness'

/**
 * A change of a series renames its dates. What was kept by the old names, notes, cancellations and
 * one-off moves, goes with the meetings, and no note is left where nothing shows it.
 */

const cleanups: (() => Promise<void>)[] = []
const setup = () => setupWith(cleanups, 'p@example.com')
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

// December 7th 2026 is a Monday.
const MONDAYS = {
  title: 'Weekly sync',
  startsLocal: '2026-12-07T10:00',
  timeZone: 'Europe/London',
  durationMinutes: 30,
  rrule: 'FREQ=WEEKLY;BYDAY=MO',
}
const series = (ctx: Harness, fields: Partial<typeof MONDAYS> & { rrule?: string } = {}) =>
  createMeeting(ctx, { ...MONDAYS, ...fields })

type Ctx = Harness
const send = async (
  ctx: Ctx,
  method: 'POST' | 'PATCH' | 'DELETE' | 'GET',
  url: string,
  payload?: object,
) => {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: web(ctx),
    ...(payload ? { payload } : {}),
  })
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300)
  return res.body ? res.json() : null
}

const write = (ctx: Ctx, m: MeetingOccurrence, at: string, body: string) =>
  send(ctx, 'POST', '/notes', {
    id: randomUUID(),
    body,
    from: [],
    anchor: { type: 'meeting', id: m.meetingId, occurrenceId: at },
  })

const edit = (ctx: Ctx, id: string, patch: object) => send(ctx, 'PATCH', `/meetings/${id}`, patch)
const move = (ctx: Ctx, id: string, at: string, patch: object) =>
  send(ctx, 'PATCH', `/meetings/${id}/occurrences/${at}`, patch)
const follow = (ctx: Ctx, id: string, from: string, patch: object) =>
  send(ctx, 'POST', `/meetings/${id}/successors`, { from, ...patch }) as Promise<MeetingOccurrence>
const cancel = (ctx: Ctx, id: string, at: string) =>
  send(ctx, 'DELETE', `/meetings/${id}/occurrences/${at}`)
const restore = (ctx: Ctx, id: string, at: string) =>
  send(ctx, 'POST', `/meetings/${id}/occurrences/${at}/restore`)

/** Each meeting of a series from December to February: the date it is known by, then where it is. */
const meetings = async (ctx: Ctx, id: string, from = '2026-11-01', to = '2027-02-01') => {
  const { occurrences } = (await send(
    ctx,
    'GET',
    `/meetings/${id}/occurrences?from=${from}&to=${to}`,
  )) as { occurrences: MeetingOccurrence[] }
  return occurrences.map((o) =>
    o.startsLocal === o.recurrenceId ? o.startsLocal : `${o.recurrenceId}>${o.startsLocal}`,
  )
}

/** Every note of a meeting, by its words: the date it is under, null for the series' own. */
const notes = async (ctx: Ctx, id: string) => {
  const found = (await send(ctx, 'GET', `/notes?anchor=meeting:${id}`)) as { notes: NoteResponse[] }
  return Object.fromEntries(found.notes.map((n) => [n.body, n.anchor?.occurrenceId ?? null]))
}

const heldAt = async (ctx: Ctx) => {
  const rows = await ctx.db.execute(sql`
    select body, to_char(held_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as held
    from notes order by body`)
  return Object.fromEntries(
    (rows.rows as { body: string; held: string }[]).map((r) => [r.body, r.held]),
  )
}

describe('the whole series, from a later meeting', () => {
  it('keeps the earlier meetings and moves every one to the new time', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await write(ctx, m, '2026-12-14T10:00', 'second')
    await write(ctx, m, '2027-01-04T10:00', 'fifth')

    await edit(ctx, m.meetingId, { startsLocal: '2027-01-04T11:00', at: '2027-01-04T10:00' })

    expect(await meetings(ctx, m.meetingId, '2026-12-01', '2027-01-05')).toEqual(
      ['12-07', '12-14', '12-21', '12-28'].map((d) => `2026-${d}T11:00`).concat('2027-01-04T11:00'),
    )
    expect(await notes(ctx, m.meetingId)).toEqual({
      second: '2026-12-14T11:00',
      fifth: '2027-01-04T11:00',
    })
    expect(await heldAt(ctx)).toEqual({ second: '2026-12-14T11:00Z', fifth: '2027-01-04T11:00Z' })
  })

  it('moves every meeting by the days the edited one moved, the first too', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await write(ctx, m, '2026-12-14T10:00', 'second')

    // As the form sends it: the rule follows the day typed.
    await edit(ctx, m.meetingId, {
      startsLocal: '2027-01-05T10:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      at: '2027-01-04T10:00',
    })

    expect(await meetings(ctx, m.meetingId, '2026-12-01', '2026-12-23')).toEqual(
      ['08', '15', '22'].map((d) => `2026-12-${d}T10:00`),
    )
    expect(await notes(ctx, m.meetingId)).toEqual({ second: '2026-12-15T10:00' })
  })

  it('moves by a week without two dates meeting on the way', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    for (const [at, words] of [
      ['2026-12-14T10:00', 'a'],
      ['2026-12-21T10:00', 'b'],
    ] as const) {
      await write(ctx, m, at, words)
    }
    await cancel(ctx, m.meetingId, '2026-12-28T10:00')
    await move(ctx, m.meetingId, '2027-01-04T10:00', { durationMinutes: 45 })

    await edit(ctx, m.meetingId, { startsLocal: '2026-12-14T10:00', at: '2026-12-07T10:00' })

    expect(await notes(ctx, m.meetingId)).toEqual({ a: '2026-12-21T10:00', b: '2026-12-28T10:00' })
    expect(await meetings(ctx, m.meetingId, '2026-12-01', '2027-01-18')).toEqual([
      '2026-12-14T10:00',
      '2026-12-21T10:00',
      '2026-12-28T10:00',
      // The cancelled one is a week on too.
      '2027-01-11T10:00',
      '2027-01-18T10:00',
    ])
  })

  it('takes what was typed to a meeting that was moved on its own before', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await move(ctx, m.meetingId, '2026-12-21T10:00', { startsLocal: '2026-12-22T15:00' })

    // Its time alone is changed: the series keeps its days, and this one the day it was moved to.
    await edit(ctx, m.meetingId, { startsLocal: '2026-12-22T11:00', at: '2026-12-21T10:00' })

    expect(await meetings(ctx, m.meetingId, '2026-12-14', '2026-12-29')).toEqual([
      '2026-12-14T11:00',
      '2026-12-21T11:00>2026-12-22T11:00',
      '2026-12-28T11:00',
    ])

    // A new day moves the series from the date the rule gave it, and its own move goes.
    await edit(ctx, m.meetingId, {
      startsLocal: '2026-12-23T11:00',
      rrule: 'FREQ=WEEKLY;BYDAY=WE',
      at: '2026-12-21T11:00',
    })
    expect(await meetings(ctx, m.meetingId, '2026-12-14', '2026-12-31')).toEqual(
      ['16', '23', '30'].map((d) => `2026-12-${d}T11:00`),
    )
  })

  it('moves the days of a rule that is not sent, every other week on two days together', async () => {
    const ctx = await setup()
    // Friday and Sunday of one week, every other week.
    const m = await series(ctx, {
      startsLocal: '2026-12-04T10:00',
      rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,SU',
    })
    await write(ctx, m, '2026-12-06T10:00', 'sunday')

    await edit(ctx, m.meetingId, { startsLocal: '2026-12-05T10:00', at: '2026-12-04T10:00' })

    // Saturday and Monday, across the turn of a week, still every other week.
    expect(await meetings(ctx, m.meetingId, '2026-12-01', '2026-12-31')).toEqual(
      ['05', '07', '19', '21'].map((d) => `2026-12-${d}T10:00`),
    )
    expect(await notes(ctx, m.meetingId)).toEqual({ sunday: '2026-12-07T10:00' })
  })

  it('starts a new rule on its first date, where the old start is not one of them', async () => {
    const ctx = await setup()
    const m = await series(ctx, { rrule: 'FREQ=WEEKLY;BYDAY=MO,WE' })
    await write(ctx, m, '2026-12-07T10:00', 'monday')

    await edit(ctx, m.meetingId, { rrule: 'FREQ=WEEKLY;BYDAY=WE', at: '2026-12-16T10:00' })

    expect(await meetings(ctx, m.meetingId, '2026-12-01', '2026-12-17')).toEqual([
      '2026-12-09T10:00',
      '2026-12-16T10:00',
    ])
    // Its Monday is no longer a meeting: the note keeps the date.
    expect(await notes(ctx, m.meetingId)).toEqual({ monday: '2026-12-07T10:00' })
  })

  it.each([
    // November has no 29th to 31st of the same kind: the series starts on the first there is.
    ['2027-01-29T10:00', 29, ['2026-11-29', '2026-12-29', '2027-01-29']],
    ['2027-01-30T10:00', 30, ['2026-11-30', '2026-12-30', '2027-01-30']],
    ['2027-01-31T10:00', 31, ['2026-12-31', '2027-01-31', '2027-03-31']],
  ])('moves a monthly series to %s', async (to, day, dates) => {
    const ctx = await setup()
    const m = await series(ctx, {
      startsLocal: '2026-11-07T10:00',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=7',
    })
    await write(ctx, m, '2027-01-07T10:00', 'january')

    await edit(ctx, m.meetingId, {
      startsLocal: to,
      rrule: `FREQ=MONTHLY;BYMONTHDAY=${day}`,
      at: '2027-01-07T10:00',
    })

    expect(await meetings(ctx, m.meetingId, '2026-11-01', '2027-04-01')).toEqual(
      expect.arrayContaining(dates.map((d) => `${d}T10:00`)),
    )
    expect((await meetings(ctx, m.meetingId, '2026-11-01', '2027-04-01'))[0]).toBe(
      `${dates[0]}T10:00`,
    )
    expect(await notes(ctx, m.meetingId)).toEqual({ january: to })
  })

  it('takes the notes of a series on the 31st to the day typed', async () => {
    const ctx = await setup()
    const m = await series(ctx, {
      startsLocal: '2026-12-31T10:00',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=31',
    })
    await write(ctx, m, '2026-12-31T10:00', 'december')
    await write(ctx, m, '2027-03-31T10:00', 'march')

    await edit(ctx, m.meetingId, {
      startsLocal: '2027-01-15T10:00',
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=15',
      at: '2027-01-31T10:00',
    })

    expect(await notes(ctx, m.meetingId)).toEqual({
      december: '2026-12-15T10:00',
      march: '2027-03-15T10:00',
    })
  })

  it('keeps the dates of a rule it cannot shift, and takes the time', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    // The last Monday of the month: the editor makes no such rule, an import may have.
    await ctx.db.execute(sql`
      update meetings set rrule = 'FREQ=MONTHLY;BYDAY=-1MO', starts_local = '2026-12-28T10:00'
      where id = ${m.meetingId}`)
    await write(ctx, m, '2027-01-25T10:00', 'january')

    await edit(ctx, m.meetingId, { startsLocal: '2027-01-26T11:00', at: '2027-01-25T10:00' })

    expect(await meetings(ctx, m.meetingId, '2026-12-01', '2027-02-01')).toEqual([
      '2026-12-28T11:00',
      '2027-01-25T11:00>2027-01-26T11:00',
    ])
    expect(await notes(ctx, m.meetingId)).toEqual({ january: '2027-01-25T11:00' })
  })

  it('moves an end date that was not changed with the meetings', async () => {
    const ctx = await setup()
    const rrule = 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261221T235959Z'
    const m = await series(ctx, { rrule })

    await edit(ctx, m.meetingId, {
      startsLocal: '2026-12-09T10:00',
      rrule: 'FREQ=WEEKLY;BYDAY=WE;UNTIL=20261221T235959Z',
      at: '2026-12-07T10:00',
    })

    expect(await meetings(ctx, m.meetingId)).toEqual(
      ['09', '16', '23'].map((d) => `2026-12-${d}T10:00`),
    )
  })

  it('keeps cancellations and moves when an end date is set', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await cancel(ctx, m.meetingId, '2026-12-14T10:00')
    await move(ctx, m.meetingId, '2026-12-21T10:00', { startsLocal: '2026-12-22T16:00' })

    await edit(ctx, m.meetingId, { rrule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261228T235959Z' })

    expect(await meetings(ctx, m.meetingId)).toEqual([
      '2026-12-07T10:00',
      '2026-12-21T10:00>2026-12-22T16:00',
      '2026-12-28T10:00',
    ])
  })
})

describe('a note whose date is gone', () => {
  it('keeps its date, and another takes its own meeting', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await write(ctx, m, '2026-12-14T10:00', 'second')
    await write(ctx, m, '2026-12-21T10:00', 'third')

    await edit(ctx, m.meetingId, { rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO' })

    expect(await notes(ctx, m.meetingId)).toEqual({
      second: '2026-12-14T10:00',
      third: '2026-12-21T10:00',
    })
  })

  it('gives up its date where another note takes it', async () => {
    const ctx = await setup()
    // Mondays and Tuesdays, moved a day on, to Tuesdays alone.
    const m = await series(ctx, { rrule: 'FREQ=WEEKLY;BYDAY=MO,TU' })
    await write(ctx, m, '2026-12-07T10:00', 'monday')
    await write(ctx, m, '2026-12-08T10:00', 'tuesday')

    await edit(ctx, m.meetingId, {
      startsLocal: '2026-12-08T10:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      at: '2026-12-07T10:00',
    })

    // Monday's went to the Tuesday; Tuesday's old one is the series' own, its day still on it.
    expect(await notes(ctx, m.meetingId)).toEqual({ monday: '2026-12-08T10:00', tuesday: null })
    expect((await heldAt(ctx)).tuesday).toBe('2026-12-08T10:00Z')
  })

  it('has its instant again when only the zone changes, and its words are not touched', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await write(ctx, m, '2026-12-14T10:00', 'second')
    const before = await ctx.db.execute(sql`select body, title, updated_at from notes`)

    await edit(ctx, m.meetingId, { timeZone: 'Asia/Shanghai' })

    expect(await heldAt(ctx)).toEqual({ second: '2026-12-14T02:00Z' })
    expect((await ctx.db.execute(sql`select body, title, updated_at from notes`)).rows).toEqual(
      before.rows,
    )
  })

  it('stays on a meeting that happens once, moved', async () => {
    const ctx = await setup()
    const m = await createMeeting(ctx, {
      title: 'Kickoff',
      startsLocal: '2026-12-30T10:00',
      timeZone: 'Europe/London',
      durationMinutes: 30,
    })
    await write(ctx, m, '2026-12-30T10:00', 'words')

    await edit(ctx, m.meetingId, { startsLocal: '2026-12-30T10:30' })
    expect(await notes(ctx, m.meetingId)).toEqual({ words: '2026-12-30T10:30' })

    await move(ctx, m.meetingId, '2026-12-30T10:30', { startsLocal: '2027-01-04T09:00' })
    expect(await notes(ctx, m.meetingId)).toEqual({ words: '2027-01-04T09:00' })
  })
})

describe('from this meeting on', () => {
  it('takes the later notes, moves and cancellations to the new series', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await write(ctx, m, '2026-12-14T10:00', 'before')
    await write(ctx, m, '2026-12-28T10:00', 'after')
    await cancel(ctx, m.meetingId, '2027-01-04T10:00')
    await move(ctx, m.meetingId, '2027-01-11T10:00', { startsLocal: '2027-01-12T09:00' })

    const next = await follow(ctx, m.meetingId, '2026-12-21T10:00', {
      startsLocal: '2026-12-22T11:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
    })

    expect(next.recurrenceId).toBe('2026-12-22T11:00')
    expect(await notes(ctx, m.meetingId)).toEqual({ before: '2026-12-14T10:00' })
    expect(await notes(ctx, next.meetingId)).toEqual({ after: '2026-12-29T11:00' })
    expect(await meetings(ctx, next.meetingId, '2026-12-01', '2027-01-20')).toEqual([
      '2026-12-22T11:00',
      '2026-12-29T11:00',
      // January 5th is the cancelled one.
      '2027-01-12T11:00>2027-01-12T09:00',
      '2027-01-19T11:00',
    ])
  })

  it('takes a note whose date was gone already, past the split, with it', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await write(ctx, m, '2026-12-14T10:00', 'early')
    await write(ctx, m, '2026-12-28T10:00', 'gone')
    // Every other week: the 14th and the 28th are no meetings.
    await edit(ctx, m.meetingId, { rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO' })

    const next = await follow(ctx, m.meetingId, '2026-12-21T10:00', {
      startsLocal: '2026-12-21T12:00',
    })

    expect(await notes(ctx, m.meetingId)).toEqual({ early: '2026-12-14T10:00' })
    expect(await notes(ctx, next.meetingId)).toEqual({ gone: '2026-12-28T10:00' })
  })

  it('stops the earlier series before the split, whatever is done to its time later', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await follow(ctx, m.meetingId, '2026-12-21T10:00', { startsLocal: '2026-12-21T12:00' })

    await edit(ctx, m.meetingId, { startsLocal: '2026-12-07T08:00', at: '2026-12-07T10:00' })

    expect(await meetings(ctx, m.meetingId)).toEqual(['07', '14'].map((d) => `2026-12-${d}T08:00`))
  })
})

describe('taking a cancellation back', () => {
  it('gives back the time and length the meeting was moved to', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await move(ctx, m.meetingId, '2027-01-04T10:00', {
      startsLocal: '2027-01-05T15:00',
      durationMinutes: 45,
    })
    await cancel(ctx, m.meetingId, '2027-01-04T10:00')
    await restore(ctx, m.meetingId, '2027-01-04T10:00')

    const back = (await send(
      ctx,
      'GET',
      `/meetings/${m.meetingId}/occurrences/2027-01-04T10:00`,
    )) as MeetingOccurrence
    expect(back).toMatchObject({
      startsLocal: '2027-01-05T15:00',
      durationMinutes: 45,
      overridden: true,
    })
  })

  it('leaves one that was never moved as the series has it', async () => {
    const ctx = await setup()
    const m = await series(ctx)
    await cancel(ctx, m.meetingId, '2027-01-04T10:00')
    await restore(ctx, m.meetingId, '2027-01-04T10:00')
    const back = (await send(
      ctx,
      'GET',
      `/meetings/${m.meetingId}/occurrences/2027-01-04T10:00`,
    )) as MeetingOccurrence
    expect(back.overridden).toBe(false)
  })
})
