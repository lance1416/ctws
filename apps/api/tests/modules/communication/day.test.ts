import type { DayMessagesResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import { call, say, setup } from './helpers'

/** One day's messages, as the wrap-up of a day lists them: by the account's day, newest first. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

describe('a day of messages', () => {
  it('is each message with its thread, and as many as the day’s counts', async () => {
    const { ctx } = await setup(cleanups)
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const to = (occurredAt: string, direction: string, subject: string) =>
      say(ctx, {
        direction,
        channel: 'message',
        occurredAt,
        subject,
        parties: [{ type: 'person', id: lena.id }],
      })
    // Oct 14 in London, in summer time, runs from 23:00Z on the 13th to 23:00Z on the 14th.
    await to('2026-10-13T22:59:00Z', 'sent', 'The day before')
    await to('2026-10-13T23:00:00Z', 'received', 'First')
    await to('2026-10-14T08:20:00Z', 'sent', 'Onsite dates')
    await to('2026-10-14T23:00:00Z', 'sent', 'The day after')

    const res = await call(ctx, 'GET', '/communication?view=day&day=2026-10-14')
    expect(res.statusCode, res.body).toBe(200)
    const { messages } = res.json() as DayMessagesResponse
    expect(messages).toMatchObject([
      {
        direction: 'sent',
        threadTitle: 'Onsite dates',
        occurredAt: '2026-10-14T08:20:00.000Z',
        otherParty: { party: { name: 'Lena Fischer' } },
      },
      { direction: 'received', threadTitle: 'First' },
    ])
    expect(messages.every((m) => m.threadId)).toBe(true)
    const counts = await call(ctx, 'GET', '/review/counts?from=2026-10-14&to=2026-10-14')
    expect(counts.json().counts).toMatchObject({ messagesSent: 1, messagesReceived: 1 })
  })

  it('counts a contact in person as met, neither sent nor received', async () => {
    const { ctx } = await setup(cleanups)
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    for (const [direction, hour] of [
      ['sent', '08'],
      ['received', '09'],
    ] as const) {
      await say(ctx, {
        direction,
        channel: 'in_person',
        occurredAt: `2026-10-14T${hour}:00:00Z`,
        parties: [{ type: 'person', id: lena.id }],
      })
    }
    const res = await call(ctx, 'GET', '/communication?view=day&day=2026-10-14')
    expect((res.json() as DayMessagesResponse).messages).toHaveLength(2)
    const counts = await call(ctx, 'GET', '/review/counts?from=2026-10-14&to=2026-10-14')
    expect(counts.json().counts).toMatchObject({
      messagesSent: 0,
      messagesReceived: 0,
      messagesMet: 2,
    })
  })
})
