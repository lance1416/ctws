import type { MeetingOccurrence, MeetingSeries, NoteResponse } from '@ctws/contracts'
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
/** A series, without the moment it was last written: taking a change back is a write too. */
const series = async (ctx: Harness, id: string) => {
  const { updatedAt: _, ...rest } = await send<MeetingSeries>(ctx, 'GET', `/meetings/${id}`)
  return rest
}
const dates = async (ctx: Harness, id: string, whole = false) =>
  (
    await send<{ occurrences: MeetingOccurrence[] }>(
      ctx,
      'GET',
      `/meetings/${id}/occurrences?from=2026-12-01&to=2027-01-20${whole ? '&parts=all' : ''}`,
    )
  ).occurrences.map((o) => [o.recurrenceId, o.startsLocal, o.durationMinutes])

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
type Changed = MeetingSeries & { change: string | null }
/** Changes the whole series, and answers what the change is known by. */
const change = async (ctx: Harness, id: string, patch: object) =>
  (await send<Changed>(ctx, 'PATCH', `/meetings/${id}`, patch)).change
const undo = async (ctx: Harness, id: string, made: string | null) => {
  expect(made).not.toBeNull()
  return call(ctx, 'POST', `/meetings/${id}/undo`, { change: made! })
}
const timeline = (ctx: Harness, id: string) =>
  send<{ entries: { event?: { payload: object } }[] }>(
    ctx,
    'GET',
    `/timeline?type=meeting&id=${id}`,
  )

describe('taking back a change of when a whole series falls', () => {
  it('brings back the dates it lost, moved or cancelled on their own, and the notes', async () => {
    for (const patch of [
      { rrule: 'FREQ=MONTHLY;BYMONTHDAY=7' },
      { rrule: null },
      { startsLocal: '2026-12-08T09:00', at: '2026-12-07T08:30' },
      { startsLocal: '2026-12-15T11:00', at: '2026-12-14T08:30' },
      { timeZone: 'Asia/Tokyo', durationMinutes: 45 },
    ]) {
      const { ctx, id } = await setup()
      const note = await send<NoteResponse>(ctx, 'POST', '/notes', {
        body: 'Said',
        anchor: { type: 'meeting', id, occurrenceId: '2026-12-14T08:30' },
      })
      const was = [await series(ctx, id), await dates(ctx, id)]
      const made = await change(ctx, id, patch)
      expect([await series(ctx, id), await dates(ctx, id)]).not.toEqual(was)
      const back = await undo(ctx, id, made)
      expect(back.statusCode, back.body).toBe(200)
      expect([await series(ctx, id), await dates(ctx, id)]).toEqual(was)
      const now = await send<NoteResponse>(ctx, 'GET', `/notes/${note.id}`)
      expect([now.anchor, now.heldAt]).toEqual([note.anchor, note.heldAt])
      // Sent twice, there is nothing more to undo.
      expect((await undo(ctx, id, made)).statusCode).toBe(404)
    }
  })

  it('brings back what the way back by hand lost', async () => {
    const { ctx, id } = await setup()
    await send(ctx, 'PATCH', `/meetings/${id}`, { rrule: 'FREQ=DAILY' })
    await send(ctx, 'PATCH', `/meetings/${id}/occurrences/2026-12-09T08:30`, {
      startsLocal: '2026-12-09T12:00',
    })
    const was = await dates(ctx, id)
    const made = await change(ctx, id, { rrule: 'FREQ=WEEKLY;BYDAY=MO' })
    expect((await undo(ctx, id, made)).statusCode).toBe(200)
    expect(await dates(ctx, id)).toEqual(was)
  })

  it('keeps a new name, and is refused once its dates were changed again', async () => {
    const { ctx, id } = await setup()
    const made = await change(ctx, id, { rrule: 'FREQ=WEEKLY;BYDAY=MO,WE' })
    await send(ctx, 'PATCH', `/meetings/${id}`, { title: 'Review' })
    await send(ctx, 'DELETE', `/meetings/${id}/occurrences/2026-12-28T08:30`)
    expect((await undo(ctx, id, made)).statusCode).toBe(409)
    await send(ctx, 'POST', `/meetings/${id}/occurrences/2026-12-28T08:30/restore`)
    expect((await undo(ctx, id, made)).statusCode).toBe(200)
    expect(await series(ctx, id)).toMatchObject({ title: 'Review', rrule: 'FREQ=WEEKLY;BYDAY=MO' })
  })

  it('is refused when a note was written on a date the series before does not have', async () => {
    const { ctx, id } = await setup()
    const made = await change(ctx, id, { rrule: 'FREQ=DAILY' })
    await send(ctx, 'POST', '/notes', {
      body: 'On a Tuesday',
      anchor: { type: 'meeting', id, occurrenceId: '2026-12-08T08:30' },
    })
    expect((await undo(ctx, id, made)).statusCode).toBe(409)
  })

  it('takes back the change it names, and never another', async () => {
    const { ctx, id } = await setup()
    const rule = await change(ctx, id, { rrule: 'FREQ=WEEKLY;BYDAY=MO,WE' })
    const length = await change(ctx, id, { durationMinutes: 45 })
    expect((await undo(ctx, id, rule)).statusCode).toBe(409)
    expect(await series(ctx, id)).toMatchObject({
      rrule: 'FREQ=WEEKLY;BYDAY=MO,WE',
      durationMinutes: 45,
    })
    expect((await undo(ctx, id, length)).statusCode).toBe(200)
    // Sent again, the change before it stands.
    expect((await undo(ctx, id, length)).statusCode).toBe(404)
    expect((await series(ctx, id)).rrule).toBe('FREQ=WEEKLY;BYDAY=MO,WE')
    expect((await undo(ctx, id, rule)).statusCode).toBe(200)
    expect((await series(ctx, id)).rrule).toBe('FREQ=WEEKLY;BYDAY=MO')
  })

  it('has no name to undo by for a change its fields say, or that took back the last', async () => {
    const { ctx, id } = await setup()
    expect(await change(ctx, id, { title: 'Review' })).toBeNull()
    expect(await change(ctx, id, { durationMinutes: 45, attendeeIds: [] })).toBeNull()
    const longer = await change(ctx, id, { durationMinutes: 60 })
    expect(await change(ctx, id, { durationMinutes: 45 })).toBeNull()
    expect((await undo(ctx, id, longer)).statusCode).toBe(404)
  })

  it('refuses one that was put back by hand without the dates it lost', async () => {
    const { ctx, id } = await setup()
    const made = await change(ctx, id, { rrule: 'FREQ=MONTHLY;BYMONTHDAY=7' })
    await change(ctx, id, { rrule: 'FREQ=WEEKLY;BYDAY=MO' })
    expect((await undo(ctx, id, made)).statusCode).toBe(409)
  })

  it('is no part of what the timeline answers', async () => {
    const { ctx, id } = await setup()
    await change(ctx, id, { rrule: 'FREQ=MONTHLY;BYMONTHDAY=7' })
    await send(ctx, 'POST', `/meetings/${id}/successors`, {
      from: '2027-01-07T08:30',
      title: 'Later',
    })
    const payloads = (await timeline(ctx, id)).entries.flatMap((e) =>
      e.event ? [e.event.payload] : [],
    )
    expect(payloads).toContainEqual({
      field: 'rrule',
      from: 'FREQ=WEEKLY;BYDAY=MO',
      to: 'FREQ=MONTHLY;BYMONTHDAY=7',
    })
    expect(JSON.stringify(payloads)).not.toMatch(/"(change|before|after|stands)"/)
  })
})

describe('a note on a meeting', () => {
  it('is refused on a day or a time that does not exist', async () => {
    const { ctx, id } = await setup()
    for (const occurrenceId of ['2026-02-30T09:00', '2026-12-07T25:00', '2026-13-01T09:00']) {
      const res = await call(ctx, 'POST', '/notes', {
        body: 'x',
        anchor: { type: 'meeting', id, occurrenceId },
      })
      expect(res.statusCode, occurrenceId).toBe(400)
    }
  })
})
