import type {
  CommunicationOverviewResponse,
  CommunicationResponse,
  LastContactsResponse,
} from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { connections } from '../../helpers/connections'
import type { Harness } from '../../helpers/harness'
import { at, call, ok, person, say, setup, thread } from './helpers'

/**
 * A contact in person went neither way: the direction its row keeps gives no turn and no "no
 * reply". Today is October 22nd 2026.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

/** What is next with the organisation, as both lists of organisations say it. */
const next = async (ctx: Harness, id: string) => {
  const last = await ok<LastContactsResponse>(ctx, '/communication?view=last-contacts')
  const { inTouch } = await ok<CommunicationOverviewResponse>(ctx, '/communication?view=overview')
  return [last.contacts, inTouch].map((rows) => rows.find((r) => r.organisationId === id)?.next)
}
const nothing = [{ kind: 'nothing' }, { kind: 'nothing' }]
const DIRECTIONS = ['sent', 'received'] as const

describe('a contact in person', () => {
  it.each(DIRECTIONS)('kept as %s, is nobody’s turn wherever it is listed', async (direction) => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction,
      channel: 'in_person',
      parties: [person(sarah)],
      occurredAt: at(21),
    })
    expect((await thread(ctx, m.threadId)).thread).toMatchObject({
      awaiting: null,
      yourTurn: false,
    })
    for (const of of [
      { type: 'person', id: sarah.id },
      { type: 'organisation', id: harbour.id },
    ] as const) {
      const { groups } = await connections(ctx, of)
      const listed = groups.flatMap((g) => g.items).find((i) => i.id === m.id)
      expect(listed, of.type).toMatchObject({ awaiting: null, yourTurn: false })
    }
    const { meetingId, recurrenceId } = await createMeeting(ctx, {
      title: 'Onsite',
      startsLocal: '2026-10-24T09:00',
      attendeeIds: [sarah.id],
    })
    const { contacts } = await ok<{ contacts: { last: { turn: unknown } }[] }>(
      ctx,
      `/meetings/${meetingId}/occurrences/${recurrenceId}/contacts`,
    )
    expect(contacts).toHaveLength(1)
    expect(contacts[0]!.last.turn).toBeNull()
  })

  it.each(DIRECTIONS)('kept as %s, is never a reply that is missing', async (direction) => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    await say(ctx, {
      direction,
      channel: 'in_person',
      parties: [person(sarah)],
      occurredAt: at(10),
    })
    expect(await next(ctx, harbour.id)).toEqual(nothing)
  })

  it.each(DIRECTIONS)('kept as %s, ends the wait for an earlier send', async (direction) => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    await say(ctx, { parties: [person(sarah, 'to')], occurredAt: at(9) })
    await say(ctx, {
      direction,
      channel: 'in_person',
      parties: [person(sarah)],
      occurredAt: at(10),
    })
    expect(await next(ctx, harbour.id)).toEqual(nothing)
  })

  it('that was an email received is no longer mine to answer', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from')],
      occurredAt: at(21),
    })
    const res = await call(ctx, 'PATCH', `/communication/${m.id}`, { channel: 'in_person' })
    expect(res.statusCode, res.body).toBe(200)
    expect((await thread(ctx, m.threadId)).thread).toMatchObject({ yourTurn: false })
    expect(await next(ctx, harbour.id)).toEqual(nothing)
  })

  it.each(DIRECTIONS)('kept as %s, says what was set by hand', async (direction) => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction,
      channel: 'in_person',
      parties: [person(sarah)],
      occurredAt: at(10),
      turn: 'me',
      followUpOn: '2026-10-26',
    })
    expect((await thread(ctx, m.threadId)).thread).toMatchObject({
      awaiting: { turn: 'me', followUpOn: '2026-10-26' },
      yourTurn: true,
    })
    const mine = { kind: 'your-turn', channel: 'in_person', on: '2026-10-26' }
    expect(await next(ctx, harbour.id)).toEqual([mine, mine])

    const res = await call(ctx, 'PATCH', `/communication/${m.id}`, { turn: 'them' })
    expect(res.statusCode, res.body).toBe(200)
    expect((await thread(ctx, m.threadId)).thread).toMatchObject({
      awaiting: { turn: 'them' },
      yourTurn: false,
    })
  })

  it.each(DIRECTIONS)('kept as %s, is answered by a message sent', async (direction) => {
    const { ctx, sarah } = await setup(cleanups)
    const m = await say(ctx, { direction, channel: 'in_person', parties: [person(sarah)] })
    const res = await call(ctx, 'POST', `/communication/${m.id}/reply`, {
      channel: 'email',
      parties: [person(sarah, 'to')],
    })
    expect(res.statusCode, res.body).toBe(201)
    expect((res.json() as CommunicationResponse).direction).toBe('sent')
  })
})
