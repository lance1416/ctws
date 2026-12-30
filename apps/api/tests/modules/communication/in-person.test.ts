import type {
  CommunicationOverviewResponse,
  CommunicationResponse,
  LastContactsResponse,
  TimelineEntry,
} from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { connections } from '../../helpers/connections'
import type { Harness } from '../../helpers/harness'
import { at, call, ok, person, say, setup, thread, threads, titles } from './helpers'

/**
 * A contact in person went neither way, whatever direction its row keeps: no turn, no "no
 * reply", and it is neither sent nor received. Today is October 22nd 2026.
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

  it.each(DIRECTIONS)('kept as %s, is under neither Sent nor Received', async (direction) => {
    const { ctx, sarah } = await setup(cleanups)
    await say(ctx, {
      direction,
      channel: 'in_person',
      subject: 'Onsite',
      parties: [person(sarah)],
      occurredAt: at(21),
    })
    await say(ctx, { subject: 'Dates', parties: [person(sarah, 'to')], occurredAt: at(20) })
    expect(titles(await threads(ctx))).toEqual(['Onsite', 'Dates'])
    expect(titles(await threads(ctx, 'channel=in_person'))).toEqual(['Onsite'])
    expect(titles(await threads(ctx, 'direction=sent'))).toEqual(['Dates'])
    expect(titles(await threads(ctx, 'direction=received'))).toEqual([])
  })

  it.each(DIRECTIONS)('kept as %s, is how one was last in touch: met', async (direction) => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction,
      channel: 'in_person',
      parties: [person(sarah)],
      occurredAt: at(21),
    })
    const { contacts } = await ok<LastContactsResponse>(ctx, '/communication?view=last-contacts')
    expect(contacts.find((c) => c.organisationId === harbour.id)?.lastContact).toEqual({
      kind: 'met',
      occurredAt: at(21),
      communicationId: m.id,
    })
    const { recent } = await ok<{ recent: unknown[] }>(ctx, '/people?view=touch')
    expect(recent).toEqual([{ personId: sarah.id, kind: 'met', at: at(21) }])
  })

  it.each(DIRECTIONS)('kept as %s, is no reply to an email', async (direction) => {
    const { ctx, sarah } = await setup(cleanups)
    const asked = await say(ctx, { parties: [person(sarah, 'to')], occurredAt: at(9) })
    const met = await say(ctx, {
      direction,
      channel: 'in_person',
      parties: [person(sarah)],
      occurredAt: at(10),
      threadId: asked.threadId,
    })
    const repliedAt = async () => {
      const { entries } = await ok<{ entries: TimelineEntry[] }>(
        ctx,
        `/timeline?type=person&id=${sarah.id}`,
      )
      return new Map(
        entries.flatMap((e) =>
          e.kind === 'message' ? [[e.message.id, e.message.answeredAt] as const] : [],
        ),
      )
    }
    // Neither the meeting nor the email before it reads as replied to.
    expect(await repliedAt()).toEqual(
      new Map([
        [asked.id, null],
        [met.id, null],
      ]),
    )
    await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from')],
      occurredAt: at(12),
      threadId: asked.threadId,
    })
    expect((await repliedAt()).get(asked.id)).toBe(at(12))
    expect((await repliedAt()).get(met.id)).toBeNull()
  })
})
