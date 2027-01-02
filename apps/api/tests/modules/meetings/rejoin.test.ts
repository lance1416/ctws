import type { MeetingOccurrence, MeetingSeries, NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson } from '../../helpers/builders'
import { connections, tryPost } from '../../helpers/connections'
import { type Harness, setupWith, web } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  let now = new Date('2026-12-01T12:00:00Z').getTime()
  // Every write at a moment of its own.
  const ctx = await setupWith(cleanups, undefined, { clock: () => new Date((now += 1000)) })
  const { meetingId } = await createMeeting(ctx, {
    title: 'Weekly review',
    startsLocal: '2026-12-07T08:30',
    timeZone: 'Europe/London',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })
  return { ctx, id: meetingId }
}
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
const dates = async (ctx: Harness, id: string) =>
  (
    await send<{ occurrences: MeetingOccurrence[] }>(
      ctx,
      'GET',
      `/meetings/${id}/occurrences?from=2026-12-01&to=2027-01-20&parts=all`,
    )
  ).occurrences.map((o) => [o.recurrenceId, o.startsLocal, o.title])
const split = (ctx: Harness, id: string, changes: object) =>
  send<MeetingOccurrence>(ctx, 'POST', `/meetings/${id}/successors`, {
    from: '2026-12-21T08:30',
    ...changes,
  })
const note = (ctx: Harness, id: string, occurrenceId: string) =>
  send<NoteResponse>(ctx, 'POST', '/notes', {
    body: `# On ${occurrenceId}`,
    anchor: { type: 'meeting', id, occurrenceId },
  })

describe('taking back a change from one meeting on', () => {
  it('leaves the series as it was: rule, moved and cancelled dates, and notes', async () => {
    const { ctx, id } = await setup()
    await send(ctx, 'PATCH', `/meetings/${id}/occurrences/2026-12-28T08:30`, {
      startsLocal: '2026-12-29T10:00',
    })
    await send(ctx, 'DELETE', `/meetings/${id}/occurrences/2027-01-04T08:30`)
    const kept = await note(ctx, id, '2026-12-28T08:30')
    const before = [await series(ctx, id), await dates(ctx, id)] as const

    // To another day of the week, daily: hardly a date has the name it had.
    const later = await split(ctx, id, {
      title: 'Daily',
      startsLocal: '2026-12-22T09:00',
      rrule: 'FREQ=DAILY',
    })
    expect(await dates(ctx, id)).not.toEqual(before[1])

    const back = await send<MeetingOccurrence>(ctx, 'POST', `/meetings/${later.meetingId}/rejoin`)
    expect(back).toMatchObject({ meetingId: id, recurrenceId: '2026-12-21T08:30' })
    expect(await dates(ctx, id)).toEqual(before[1])
    expect(await series(ctx, id)).toEqual(before[0])
    expect((await call(ctx, 'GET', `/meetings/${later.meetingId}`)).statusCode).toBe(404)
    expect(await send<NoteResponse>(ctx, 'GET', `/notes/${kept.id}`)).toMatchObject({
      anchor: kept.anchor,
    })
    // Sent twice, there is nothing more to undo.
    const again = await call(ctx, 'POST', `/meetings/${later.meetingId}/rejoin`)
    expect(again.statusCode).toBe(404)
  })

  it('keeps what was connected to the new series meanwhile', async () => {
    const { ctx, id } = await setup()
    const later = await split(ctx, id, { title: 'Review' })
    const ann = (await createPerson(ctx, { name: 'Ann' })).id
    const res = await tryPost(ctx, '/api/v1/connections', {
      from: { type: 'meeting', id: later.meetingId },
      to: { type: 'person', id: ann },
      as: 'link',
      why: 'speaks',
    })
    expect(res.statusCode, res.body).toBe(200)
    const written = await note(ctx, later.meetingId, '2026-12-28T08:30')
    await send(ctx, 'POST', `/meetings/${later.meetingId}/rejoin`)
    const { groups } = await connections(ctx, { type: 'meeting', id })
    expect(groups.flatMap((g) => g.items.map((i) => i.id)).sort()).toEqual([ann, written.id].sort())
  })

  it('is refused after a later change of either series, which stays', async () => {
    for (const change of ['new', 'moved', 'old', 'split'] as const) {
      const { ctx, id } = await setup()
      const { meetingId: later } = await split(ctx, id, { title: 'Review' })
      if (change === 'new') await send(ctx, 'PATCH', `/meetings/${later}`, { location: 'Room 4' })
      if (change === 'old') await send(ctx, 'PATCH', `/meetings/${id}`, { location: 'Room 4' })
      if (change === 'moved') {
        await send(ctx, 'PATCH', `/meetings/${later}/occurrences/2026-12-28T08:30`, {
          startsLocal: '2026-12-29T08:30',
        })
      }
      if (change === 'split') {
        await send(ctx, 'POST', `/meetings/${later}/successors`, {
          from: '2027-01-04T08:30',
          title: 'Again',
        })
      }
      const was = await dates(ctx, id)
      const res = await call(ctx, 'POST', `/meetings/${later}/rejoin`)
      expect(res.statusCode, change).toBe(409)
      expect(await dates(ctx, id)).toEqual(was)
    }
  })

  it('is refused when a note was written on a date the series before does not have', async () => {
    const { ctx, id } = await setup()
    const later = await split(ctx, id, { startsLocal: '2026-12-21T10:00' })
    await note(ctx, later.meetingId, '2026-12-28T10:00')
    const res = await call(ctx, 'POST', `/meetings/${later.meetingId}/rejoin`)
    expect(res.statusCode).toBe(409)
  })

  it('is not there for a series nothing was split from', async () => {
    const { ctx, id } = await setup()
    expect((await call(ctx, 'POST', `/meetings/${id}/rejoin`)).statusCode).toBe(404)
  })
})
