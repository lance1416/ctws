import type {
  AwaitingRow,
  CommunicationOverviewResponse,
  CommunicationResponse,
  LastContactsResponse,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import type { Harness } from '../../helpers/harness'
import { at, call, log, ok, person, say, setup, thread, threads } from './helpers'

/** Whose turn the last message of a thread makes it: theirs, mine or nobody's, and by when. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const listed = async (ctx: Harness, query: string) =>
  (await ok<{ awaiting: AwaitingRow[] }>(ctx, `/communication?${query}`)).awaiting.map((r) => [
    r.id,
    r.turn,
    r.followUpOn,
  ])
const change = (ctx: Harness, id: string, body: object) =>
  call(ctx, 'PATCH', `/communication/${id}`, body)
const changed = async (ctx: Harness, id: string, body: object) => {
  const res = await change(ctx, id, body)
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as CommunicationResponse
}
const stored = async (ctx: Harness, id: string) =>
  (
    await ctx.db.execute(sql`
      select awaiting_reply, follow_up_on::text, turn, turn_on::text
      from communications where id = ${id}`)
  ).rows[0]

describe('whose turn it is', () => {
  it('is mine to answer in two days or call back in seven, theirs after a call either way', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const received = { direction: 'received', occurredAt: at(21) }
    const cases = [
      [{ ...received, parties: [person(sarah, 'from')], turn: 'me' }, '2026-10-23'],
      [{ ...received, channel: 'message', parties: [person(sarah)], turn: 'me' }, '2026-10-23'],
      [{ ...received, channel: 'call', parties: [person(sarah)], turn: 'me' }, '2026-10-28'],
      [{ ...received, channel: 'in_person', parties: [person(sarah)], turn: 'them' }, '2026-10-26'],
      [{ channel: 'call', occurredAt: at(21), parties: [person(sarah)], turn: 'me' }, '2026-10-28'],
      [{ occurredAt: at(21), parties: [person(sarah, 'to')], turn: 'them' }, '2026-10-26'],
    ] as const
    const made = []
    for (const [body, day] of cases) {
      const m = await say(ctx, body)
      expect([m.turn, m.followUpOn, m.awaitingReply]).toEqual([
        body.turn,
        day,
        body.turn === 'them',
      ])
      expect((await thread(ctx, m.threadId)).thread).toMatchObject({
        awaiting: { turn: body.turn, messageId: m.id, followUpOn: day, waitingDays: 1 },
        yourTurn: body.turn === 'me',
      })
      made.push(m)
    }
    const theirs = made.filter((m) => m.turn === 'them').map((m) => m.id)
    expect(new Set((await listed(ctx, 'view=awaiting')).map(([id]) => id))).toEqual(new Set(theirs))
    expect((await threads(ctx, 'awaiting=true')).counts.awaiting).toBe(2)

    // What is due covers both, by today or by the end of what a calendar shows.
    expect(await listed(ctx, 'view=followups')).toEqual([])
    expect((await listed(ctx, 'view=followups&to=2026-10-23')).map(([, turn]) => turn)).toEqual([
      'me',
      'me',
    ])
    expect(await listed(ctx, 'view=followups&to=2026-10-28')).toHaveLength(6)
  })

  it('refuses a turn that the message cannot give', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const refused = async (body: object) =>
      expect((await log(ctx, body)).statusCode, JSON.stringify(body)).toBe(400)
    await refused({
      direction: 'sent',
      channel: 'email',
      parties: [person(sarah, 'to')],
      turn: 'me',
    })
    await refused({
      direction: 'received',
      channel: 'message',
      parties: [person(sarah)],
      turn: 'them',
    })
    const email = await say(ctx, { direction: 'received', parties: [person(sarah, 'from')] })
    expect((await change(ctx, email.id, { turn: 'them' })).statusCode).toBe(422)
    const reply = await call(ctx, 'POST', `/communication/${email.id}/reply`, { turn: 'me' })
    expect(reply.statusCode).toBe(422)
  })

  it('is said of a received one to be nobody’s, which its age does not change', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from')],
      occurredAt: at(21),
    })
    const row = async () => (await thread(ctx, m.threadId)).thread
    expect(await row()).toMatchObject({ awaiting: null, yourTurn: true })
    await changed(ctx, m.id, { turn: 'nobody' })
    expect(await row()).toMatchObject({ awaiting: null, yourTurn: false })
    expect((await changed(ctx, m.id, { turn: 'me', followUpOn: '2026-10-22' })).followUpOn).toBe(
      '2026-10-22',
    )
    expect(await listed(ctx, 'view=followups')).toEqual([[m.id, 'me', '2026-10-22']])
    await changed(ctx, m.id, { turn: null })
    expect(await row()).toMatchObject({ awaiting: null, yourTurn: true })
  })

  it('ends with the next message, and returns when that one goes', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction: 'received',
      channel: 'call',
      parties: [person(sarah)],
      occurredAt: at(20),
      turn: 'me',
    })
    const next = await say(ctx, {
      channel: 'call',
      parties: [person(sarah)],
      occurredAt: at(21),
      threadId: m.threadId,
    })
    expect(await listed(ctx, 'view=followups&to=2026-12-31')).toEqual([])
    const read = await ok<CommunicationResponse>(ctx, `/communication/${m.id}`)
    expect([read.turn, read.followUpOn]).toEqual([null, null])
    // Saved as it was read, it still says what it said.
    await changed(ctx, m.id, { subject: 'About the fee', turn: null, followUpOn: null })
    await call(ctx, 'DELETE', `/communication/${next.id}`)
    expect(await listed(ctx, 'view=followups&to=2026-12-31')).toEqual([[m.id, 'me', '2026-10-27']])
  })

  it('goes with a change of direction only where the message can still say it', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const spoke = await say(ctx, {
      channel: 'call',
      parties: [person(sarah)],
      turn: 'them',
      followUpOn: '2026-10-30',
    })
    const waiting = { awaiting_reply: true, follow_up_on: '2026-10-30', turn: null, turn_on: null }
    const other = { awaiting_reply: false, follow_up_on: null, turn: 'them', turn_on: '2026-10-30' }
    expect(await stored(ctx, spoke.id)).toEqual(waiting)
    const turned = await changed(ctx, spoke.id, { direction: 'received' })
    expect([turned.turn, turned.followUpOn]).toEqual(['them', '2026-10-30'])
    expect(await stored(ctx, spoke.id)).toEqual(other)
    await changed(ctx, spoke.id, { direction: 'sent' })
    expect(await stored(ctx, spoke.id)).toEqual(waiting)

    const wrote = await say(ctx, { channel: 'message', parties: [person(sarah)], turn: 'them' })
    expect((await changed(ctx, wrote.id, { direction: 'received' })).turn).toBeNull()
  })

  it('is nobody’s once the last party is deleted', async () => {
    const { ctx, james, sarah } = await setup(cleanups)
    const ids = []
    for (const body of [
      { channel: 'call', direction: 'received', turn: 'them' },
      { channel: 'call', direction: 'received', turn: 'me' },
      { channel: 'call', direction: 'sent', turn: 'them' },
    ]) {
      ids.push((await say(ctx, { ...body, parties: [person(james)] })).id)
    }
    const kept = await say(ctx, {
      channel: 'call',
      parties: [person(james), person(sarah)],
      turn: 'them',
    })
    const res = await call(ctx, 'DELETE', `/people/${james.id}`)
    expect(res.statusCode, res.body).toBe(204)
    for (const id of ids) {
      expect(await stored(ctx, id)).toEqual({
        awaiting_reply: false,
        follow_up_on: null,
        turn: 'nobody',
        turn_on: null,
      })
    }
    expect((await listed(ctx, 'view=followups&to=2026-12-31')).map(([id]) => id)).toEqual([kept.id])
  })

  it('is left alone by a page that only knows of waiting', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction: 'received',
      channel: 'call',
      parties: [person(sarah)],
      turn: 'me',
    })
    expect((await changed(ctx, m.id, { awaitingReply: false })).turn).toBe('me')
    await changed(ctx, m.id, { turn: 'them' })
    expect((await changed(ctx, m.id, { awaitingReply: false })).turn).toBeNull()
  })

  it('of nobody or me after a sent one is no answer missing', async () => {
    const { ctx, sarah, harbour } = await setup(cleanups)
    const m = await say(ctx, {
      channel: 'call',
      parties: [person(sarah)],
      occurredAt: at(10),
    })
    const next = async () => {
      const last = await ok<LastContactsResponse>(ctx, '/communication?view=last-contacts')
      const { inTouch } = await ok<CommunicationOverviewResponse>(
        ctx,
        '/communication?view=overview',
      )
      return [last.contacts, inTouch].map(
        (rows) => rows.find((r) => r.organisationId === harbour.id)?.next,
      )
    }
    expect(await next()).toEqual([
      { kind: 'no-reply', days: 12 },
      { kind: 'no-reply', days: 12 },
    ])
    await changed(ctx, m.id, { turn: 'nobody' })
    expect(await next()).toEqual([{ kind: 'nothing' }, { kind: 'nothing' }])
    await changed(ctx, m.id, { turn: 'me' })
    const mine = { kind: 'your-turn', channel: 'call', on: '2026-10-17' }
    expect(await next()).toEqual([mine, mine])
  })

  it('reads whatever a version that knows only the wait for a reply has left', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const m = await say(ctx, {
      direction: 'received',
      channel: 'call',
      parties: [person(sarah)],
      turn: 'me',
    })
    // It turns the message round, then makes it wait, then stops that.
    await ctx.db.execute(sql`update communications set direction = 'sent' where id = ${m.id}`)
    expect((await ok<CommunicationResponse>(ctx, `/communication/${m.id}`)).turn).toBe('me')
    await ctx.db.execute(sql`
      update communications set awaiting_reply = true, follow_up_on = '2026-10-25'
      where id = ${m.id}`)
    expect(await listed(ctx, 'view=awaiting')).toEqual([[m.id, 'them', '2026-10-25']])
    expect(await listed(ctx, 'view=followups&to=2026-12-31')).toEqual([
      [m.id, 'them', '2026-10-25'],
    ])
    // Saved here, only one of the two is left.
    await changed(ctx, m.id, { followUpOn: '2026-10-26' })
    expect(await stored(ctx, m.id)).toEqual({
      awaiting_reply: true,
      follow_up_on: '2026-10-26',
      turn: null,
      turn_on: null,
    })
  })
})
