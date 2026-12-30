import type { LostResponse, MeetingOccurrence } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { type Harness, secondUser, setupWith } from '../../helpers/harness'

/** What a change to a series would lose is said before it is made, and is what it then loses. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const call = async (
  ctx: Harness,
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: object,
) => {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1/meetings/${url}`,
    headers: ctx.authed,
    ...(body ? { payload: body } : {}),
  })
  expect(res.statusCode, res.body).toBeLessThan(300)
  return res.body ? (res.json() as unknown) : null
}
const lost = (ctx: Harness, id: string, body: object) =>
  call(ctx, 'POST', `${id}/lost`, body) as Promise<LostResponse>
const own = async (ctx: Harness) => {
  const { rows } = await ctx.db.execute(sql`
    select count(*) filter (where not cancelled)::int as moved,
      count(*) filter (where cancelled)::int as cancelled from meeting_exceptions`)
  return rows[0] as LostResponse
}

/** Mondays at 9 from March 2nd 2026: the 9th on Wednesday, the 16th longer, the 23rd cancelled. */
async function series() {
  const ctx = await setupWith(cleanups, undefined, {
    clock: () => new Date('2026-03-01T12:00:00Z'),
  })
  const { meetingId: id } = await createMeeting(ctx, {
    startsLocal: '2026-03-02T09:00',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })
  await call(ctx, 'PATCH', `${id}/occurrences/2026-03-09T09:00`, {
    startsLocal: '2026-03-11T14:00',
  })
  await call(ctx, 'PATCH', `${id}/occurrences/2026-03-16T09:00`, { durationMinutes: 90 })
  await call(ctx, 'DELETE', `${id}/occurrences/2026-03-23T09:00`)
  return { ctx, id }
}

describe('what a change to a series would lose', () => {
  it('is nothing where each date is still made, whatever its new name', async () => {
    const { ctx, id } = await series()
    for (const body of [
      { title: 'Other' },
      { durationMinutes: 45 },
      { rrule: 'FREQ=WEEKLY;BYDAY=MO,WE' },
      { at: '2026-03-02T09:00', startsLocal: '2026-03-03T10:00' },
    ]) {
      expect(await lost(ctx, id, body), JSON.stringify(body)).toEqual({ moved: 0, cancelled: 0 })
      await call(ctx, 'PATCH', id, body)
      expect(await own(ctx), JSON.stringify(body)).toEqual({ moved: 2, cancelled: 1 })
    }
  })

  it.each([
    [{ rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO' }, { moved: 1, cancelled: 1 }],
    [{ rrule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20260309T235959Z' }, { moved: 1, cancelled: 1 }],
    [{ rrule: 'FREQ=MONTHLY;BYMONTHDAY=2' }, { moved: 2, cancelled: 1 }],
    [{ rrule: null }, { moved: 2, cancelled: 1 }],
  ])('is each date of its own that %j does not make', async (body, gone) => {
    const { ctx, id } = await series()
    expect(await lost(ctx, id, body)).toEqual(gone)
    // Only asked: all is as it was.
    expect(await own(ctx)).toEqual({ moved: 2, cancelled: 1 })
    await call(ctx, 'PATCH', id, body)
    expect(await own(ctx)).toEqual({ moved: 2 - gone.moved, cancelled: 1 - gone.cancelled })
  })

  it('counts from a date on only those from there, not the one whose time was typed', async () => {
    const { ctx, id } = await series()
    const rrule = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO'
    const cases = [
      [
        { from: '2026-03-16T09:00', rrule },
        { moved: 0, cancelled: 1 },
        { moved: 2, cancelled: 0 },
      ],
      [
        {
          from: '2026-03-09T09:00',
          startsLocal: '2026-03-12T09:00',
          rrule: 'FREQ=DAILY;INTERVAL=5',
        },
        { moved: 1, cancelled: 1 },
        // The one on the screen has the time typed for it, no longer one of its own.
        { moved: 0, cancelled: 0 },
      ],
    ] as const
    for (const [body, gone, left] of cases) {
      expect(await lost(ctx, id, body)).toEqual(gone)
      const next = (await call(ctx, 'POST', `${id}/successors`, body)) as MeetingOccurrence
      expect(await own(ctx)).toEqual(left)
      await call(ctx, 'POST', `${next.meetingId}/rejoin`)
      expect(await own(ctx)).toEqual({ moved: 2, cancelled: 1 })
    }
  })

  it('refuses what the change itself refuses, and a series of another account', async () => {
    const { ctx, id } = await series()
    const ask = (who: Harness, body: object) =>
      who.app.inject({
        method: 'POST',
        url: `/api/v1/meetings/${id}/lost`,
        headers: who.authed,
        payload: body,
      })
    expect((await ask(ctx, { from: '2026-03-10T09:00', title: 'x', rrule: null })).statusCode).toBe(
      404,
    )
    expect((await ask(ctx, { rrule: 'FREQ=WEEKLY;BYDAY=TU' })).statusCode).toBe(422)
    expect((await ask(await secondUser(ctx), { rrule: null })).statusCode).toBe(404)
  })
})
