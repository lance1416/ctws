import type { ContactBefore, LastContactsResponse, ThreadsResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createOrganisation } from '../../helpers/builders'
import { connections, tryPost } from '../../helpers/connections'
import type { Harness } from '../../helpers/harness'
import { at, call, ok, organisation, person, say, setup } from './helpers'

/** What the list of organisations says is next with each. Today is October 22nd 2026. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const read = (ctx: Harness) => ok<LastContactsResponse>(ctx, '/communication?view=last-contacts')
const next = async (ctx: Harness, id: string) => {
  const { contacts, coming } = await read(ctx)
  return [...contacts, ...coming].find((c) => c.organisationId === id)?.next
}
const meet = (ctx: Harness, title: string, startsLocal: string, attendeeIds: string[] = []) =>
  createMeeting(ctx, { title, startsLocal, attendeeIds: attendeeIds as never[] })

it('says of a call I owe the same everywhere it is listed', async () => {
  const { ctx, harbour, sarah } = await setup(cleanups)
  const { id } = await say(ctx, {
    channel: 'call',
    parties: [person(sarah)],
    occurredAt: at(21),
    turn: 'me',
    followUpOn: '2026-10-26',
  })
  const mine = { turn: 'me', followUpOn: '2026-10-26' }
  const { threads } = await ok<ThreadsResponse>(ctx, '/communication/threads')
  expect(threads).toMatchObject([{ channel: 'call', awaiting: mine, yourTurn: true }])
  for (const of of [
    { type: 'person', id: sarah.id },
    { type: 'organisation', id: harbour.id },
  ] as const) {
    const { groups } = await connections(ctx, of)
    const listed = groups.flatMap((g) => g.items).find((i) => i.id === id)
    expect(listed, of.type).toMatchObject({ channel: 'call', awaiting: mine, yourTurn: true })
  }
  expect(await next(ctx, harbour.id)).toEqual({
    kind: 'your-turn',
    channel: 'call',
    on: '2026-10-26',
  })
  const { meetingId, recurrenceId } = await meet(ctx, 'Onsite', '2026-10-24T09:00', [sarah.id])
  const { contacts } = await ok<{ contacts: { last: ContactBefore }[] }>(
    ctx,
    `/meetings/${meetingId}/occurrences/${recurrenceId}/contacts`,
  )
  expect(contacts).toMatchObject([{ last: { channel: 'call', ...mine } }])
})

describe('what comes next with an organisation', () => {
  it('is the soonest meeting to come that its people attend, never in touch or not', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    await meet(ctx, 'Later', '2026-10-30T09:00', [sarah.id])
    const onsite = await meet(ctx, 'Onsite', '2026-10-24T09:00', [sarah.id])
    const { contacts, coming } = await read(ctx)
    expect(contacts).toEqual([])
    expect(coming).toEqual([
      {
        organisationId: harbour.id,
        next: {
          kind: 'meeting',
          meetingId: onsite.meetingId,
          recurrenceId: '2026-10-24T09:00',
          title: 'Onsite',
          startsAt: expect.any(String),
          on: '2026-10-24',
        },
      },
    ])
  })

  it('is one connected to it, but not one that is over or cancelled', async () => {
    const { ctx } = await setup(cleanups)
    const { id } = await createOrganisation(ctx, { name: 'Morrow' })
    const held = await meet(ctx, 'Held', '2026-10-20T09:00')
    const off = await meet(ctx, 'Off', '2026-10-23T09:00')
    const weekly = await createMeeting(ctx, {
      title: 'Weekly',
      startsLocal: '2026-10-05T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
    })
    for (const m of [held, off, weekly]) {
      const res = await tryPost(ctx, '/api/v1/connections', {
        from: { type: 'organisation', id },
        to: { type: 'meeting', id: m.meetingId },
      })
      expect(res.statusCode, res.body).toBe(200)
    }
    await call(ctx, 'DELETE', `/meetings/${off.meetingId}`)
    expect(await next(ctx, id)).toMatchObject({ title: 'Weekly', on: '2026-10-26' })
  })

  it('is not a meeting on a day after someone left', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    await meet(ctx, 'Onsite', '2026-11-20T09:00', [sarah.id])
    const roles = [{ organisationId: harbour.id, from: '2025-01', to: '2026-10' }]
    expect((await call(ctx, 'PUT', `/people/${sarah.id}/roles`, { roles })).statusCode).toBe(200)
    expect(await next(ctx, harbour.id)).toBeUndefined()
  })

  it('puts the soonest day first, then a turn of mine, then no reply', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    await say(ctx, { parties: [organisation(harbour.id, 'to')], occurredAt: at(5) })
    expect(await next(ctx, harbour.id)).toMatchObject({ kind: 'no-reply' })

    await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from')],
      occurredAt: at(12),
    })
    expect(await next(ctx, harbour.id)).toEqual({ kind: 'your-turn', channel: 'email', on: null })

    await meet(ctx, 'Onsite', '2026-10-24T09:00', [sarah.id])
    expect(await next(ctx, harbour.id)).toMatchObject({ kind: 'meeting' })

    await say(ctx, {
      parties: [person(sarah, 'to')],
      occurredAt: at(21),
      turn: 'them',
      followUpOn: '2026-10-23',
    })
    expect(await next(ctx, harbour.id)).toMatchObject({ kind: 'follow-up', on: '2026-10-23' })

    await say(ctx, {
      channel: 'call',
      parties: [person(sarah)],
      occurredAt: at(21),
      turn: 'me',
      followUpOn: '2026-10-22',
    })
    expect(await next(ctx, harbour.id)).toEqual({
      kind: 'your-turn',
      channel: 'call',
      on: '2026-10-22',
    })
  })
})
