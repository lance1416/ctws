import type { ContactBefore, MeetingOccurrence } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson } from '../../helpers/builders'
import { made } from '../../helpers/connections'
import { type Harness, setupWith } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})
const NOW = new Date('2026-06-10T12:00:00Z')

async function contacts(ctx: Harness, m: Pick<MeetingOccurrence, 'meetingId' | 'recurrenceId'>) {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/meetings/${m.meetingId}/occurrences/${m.recurrenceId}/contacts`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  const list = (res.json() as { contacts: { personId: string; last: ContactBefore }[] }).contacts
  return new Map(list.map((c) => [c.personId, c.last]))
}

describe('the last contact with who attends', () => {
  it('is a message, Cc too but not Bcc, or a meeting, with whose turn the thread is', async () => {
    const ctx = await setupWith(cleanups, undefined, { clock: () => NOW })
    const [ann, bob, cat, dan, eve] = await Promise.all(
      ['Ann', 'Bob', 'Cat', 'Dan', 'Eve'].map(
        async (name) => (await createPerson(ctx, { name })).id,
      ),
    )
    const standup = await createMeeting(ctx, {
      title: 'Standup',
      startsLocal: '2026-06-01T09:00',
      timeZone: 'UTC',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      attendeeIds: [bob!, dan!],
    })
    const email = (fields: object) =>
      made(ctx, '/api/v1/communication', { direction: 'sent', channel: 'email', ...fields })
    const to = (id: string | undefined, role = 'to') => ({ type: 'person', id, role })
    const asked = await email({
      occurredAt: '2026-06-09T09:00:00Z',
      parties: [to(ann), to(cat, 'cc'), to(eve, 'bcc')],
      turn: 'them',
    })
    await email({
      direction: 'received',
      occurredAt: '2026-06-02T09:00:00Z',
      parties: [to(dan, 'from')],
    })
    const review = await createMeeting(ctx, {
      title: 'Review',
      startsLocal: '2026-06-12T09:00',
      timeZone: 'UTC',
      attendeeIds: [ann!, bob!, cat!, dan!, eve!],
    })

    const last = await contacts(ctx, review)
    const message = {
      type: 'communication',
      id: asked,
      at: '2026-06-09T09:00:00.000Z',
      turn: 'them',
    }
    expect(last.get(ann!)).toMatchObject(message)
    expect(last.get(cat!)).toMatchObject(message)
    const met = {
      type: 'meeting',
      id: standup.meetingId,
      recurrenceId: '2026-06-08T09:00',
      at: '2026-06-08T09:00:00.000Z',
    }
    expect(last.get(bob!)).toEqual(met)
    expect(last.get(dan!)).toEqual(met)
    expect(last.has(eve!)).toBe(false)

    // Of one that is over, what was before it; not itself.
    const second = await contacts(ctx, { ...standup, recurrenceId: '2026-06-08T09:00' })
    expect(second.get(bob!)).toMatchObject({ recurrenceId: '2026-06-01T09:00' })
    expect(second.get(dan!)).toMatchObject({ type: 'communication', turn: 'me' })
    expect(await contacts(ctx, { ...standup, recurrenceId: '2026-06-01T09:00' })).toEqual(new Map())
  })

  it('is one answer, however many attend', async () => {
    const ctx = await setupWith(cleanups, undefined, { clock: () => NOW })
    const all = await Promise.all(
      Array.from({ length: 30 }, async (_, i) => (await createPerson(ctx, { name: `P${i}` })).id),
    )
    const few = await createMeeting(ctx, { title: 'Few', attendeeIds: all.slice(0, 2) })
    const many = await createMeeting(ctx, { title: 'Many', attendeeIds: all })
    const pool = ctx.db.$client
    const run = pool.query.bind(pool) as (...args: unknown[]) => unknown
    let asked = 0
    pool.query = ((...args: unknown[]) => {
      asked += 1
      return run(...args)
    }) as typeof pool.query
    await contacts(ctx, few)
    const once = asked
    asked = 0
    await contacts(ctx, many)
    expect(asked).toBe(once)
  })
})
