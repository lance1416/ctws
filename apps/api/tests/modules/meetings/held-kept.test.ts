import type { MeetingOccurrence } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { type Harness, setupWith } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

/** Mondays from December 7th; those of the 7th and the 14th are over, the 21st has just begun. */
const NOW = new Date('2026-12-21T09:10:00Z')
async function setup(rrule: string | null = 'FREQ=WEEKLY;BYDAY=MO') {
  const ctx = await setupWith(cleanups, undefined, { clock: () => NOW })
  const { meetingId } = await createMeeting(ctx, { startsLocal: '2026-12-07T09:00', rrule })
  return { ctx, id: meetingId }
}
const cancelFrom = (ctx: Harness, id: string, from: string, held?: number) =>
  ctx.app.inject({
    method: 'DELETE',
    url: `/api/v1/meetings/${id}/occurrences?from=${from}${held === undefined ? '' : `&held=${held}`}`,
    headers: ctx.authed,
  })
async function days(ctx: Harness, id: string): Promise<string[] | null> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/meetings/${id}/occurrences?from=2026-12-01&to=2027-01-08&parts=all`,
    headers: ctx.authed,
  })
  if (res.statusCode === 404) return null
  return res
    .json<{ occurrences: MeetingOccurrence[] }>()
    .occurrences.map((o) => o.startsLocal.slice(5, 10))
}
const ALL = ['12-07', '12-14', '12-21', '12-28', '01-04']

describe('cancelling this one and all later', () => {
  it('needs nothing more from a date still to come', async () => {
    const { ctx, id } = await setup()
    expect((await cancelFrom(ctx, id, '2026-12-28T09:00')).statusCode).toBe(204)
    expect(await days(ctx, id)).toEqual(ALL.slice(0, 3))
  })

  it('from a date held is refused without the number held, or with a wrong one', async () => {
    const { ctx, id } = await setup()
    for (const held of [undefined, 0, 1, 3]) {
      const res = await cancelFrom(ctx, id, '2026-12-14T09:00', held)
      expect(res.statusCode, String(held)).toBe(409)
      expect(res.json()).toMatchObject({
        detail: '2 of these meetings already took place. Nothing was cancelled.',
      })
    }
    expect(await days(ctx, id)).toEqual(ALL)
    expect((await cancelFrom(ctx, id, '2026-12-14T09:00', 2)).statusCode).toBe(204)
    expect(await days(ctx, id)).toEqual(['12-07'])
  })

  it('from the first date is the whole series, and asks the same', async () => {
    const { ctx, id } = await setup()
    expect((await cancelFrom(ctx, id, '2026-12-07T09:00')).statusCode).toBe(409)
    expect(await days(ctx, id)).toEqual(ALL)
    expect((await cancelFrom(ctx, id, '2026-12-07T09:00', 3)).statusCode).toBe(204)
    expect(await days(ctx, id)).toBeNull()
  })

  it('counts those of later parts, and not one cancelled', async () => {
    const { ctx, id } = await setup()
    const off = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/meetings/${id}/occurrences/2026-12-07T09:00`,
      headers: ctx.authed,
    })
    expect(off.statusCode).toBe(204)
    const split = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/meetings/${id}/successors`,
      headers: ctx.authed,
      payload: { from: '2026-12-21T09:00', title: 'Review' },
    })
    expect(split.statusCode, split.body).toBe(201)
    expect((await cancelFrom(ctx, id, '2026-12-07T09:00', 1)).statusCode).toBe(409)
    expect((await cancelFrom(ctx, id, '2026-12-07T09:00', 2)).statusCode).toBe(204)
  })

  it('asks the same of a meeting that happens once', async () => {
    const { ctx, id } = await setup(null)
    expect((await cancelFrom(ctx, id, '2026-12-07T09:00')).statusCode).toBe(409)
    expect((await cancelFrom(ctx, id, '2026-12-07T09:00', 1)).statusCode).toBe(204)
  })
})
