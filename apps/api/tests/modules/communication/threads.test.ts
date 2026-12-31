import type {
  AddressPersonResponse,
  CommunicationResponse,
  PersonResponse,
  ThreadChoicesResponse,
  ThreadPartiesResponse,
  ThreadSuggestionResponse,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import { secondUser, type Harness } from '../../helpers/harness'
import {
  at,
  call,
  log,
  ok,
  organisation,
  person,
  say,
  setup,
  thread,
  threads,
  titles,
} from './helpers'

/**
 * Threads: what a row says, what narrows the list, how a message moves between them, and what is
 * suggested while one is recorded.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const address = (value: string, role = 'to') => ({ type: 'address', address: value, role })

const patch = async (ctx: Harness, id: string, body: object) => {
  const res = await call(ctx, 'PATCH', `/communication/${id}`, body)
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as CommunicationResponse
}

describe('a row', () => {
  it('names who the last message was to or from, and counts the others', async () => {
    const { ctx, harbour, sarah, james } = await setup(cleanups)
    await say(ctx, {
      parties: [
        person(sarah, 'to'),
        organisation(harbour.id),
        person(james, 'to'),
        address('desk@example.org', 'bcc'),
      ],
      subject: 'Two to',
      occurredAt: at(2),
    })
    await say(ctx, {
      parties: [person(sarah, 'to'), person(james, 'cc')],
      subject: 'One copied',
      occurredAt: at(1),
    })
    const [two, copied] = (await threads(ctx)).threads
    expect(two!.otherParty).toMatchObject({
      party: { name: 'Sarah Whitfield', org: 'Harbour & Lane LLP' },
      more: 1,
      moreCc: 0,
    })
    expect(copied!.otherParty).toMatchObject({ more: 0, moreCc: 1 })
    expect([two!.partyRole, two!.yourTurn]).toEqual([null, false])
  })
})

describe('the name of a thread', () => {
  it('stays when an answer is dated before what it answers', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const to = [person(sarah, 'to')]
    const first = await say(ctx, { parties: to, subject: 'Keys', occurredAt: at(3) })
    await say(ctx, {
      parties: to,
      subject: 'Re: Keys',
      threadId: first.threadId,
      occurredAt: at(2),
    })
    expect((await threads(ctx)).threads.map((t) => t.title)).toEqual(['Keys'])
  })
})

describe('"Your turn"', () => {
  // It is 2026-10-22 for each account below: the 8th is 14 days before, the 7th 15.
  it.each([
    ['Europe/London', at(8), true],
    ['Europe/London', at(7), false],
    // 00:30 on the 8th in London, still the 7th in UTC.
    ['Europe/London', '2026-10-07T23:30:00.000Z', true],
    // 22:00 on the 7th in Los Angeles, already the 8th in UTC.
    ['America/Los_Angeles', '2026-10-08T05:00:00.000Z', false],
  ])('in %s, after a message received at %s, shows: %s', async (zone, occurredAt, shows) => {
    const { ctx, sarah } = await setup(cleanups)
    await ctx.db.execute(sql`update users set timezone = ${zone}`)
    const message = await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from')],
      occurredAt,
    })
    // The list, the same list on a person's page, and the thread itself.
    const rows = [
      (await threads(ctx)).threads[0]!,
      (await threads(ctx, `with=person:${sarah.id}`)).threads[0]!,
      (await thread(ctx, message.threadId)).thread,
    ]
    expect(rows.map((r) => r.yourTurn)).toEqual([shows, shows, shows])
  })
})

describe('the filters', () => {
  async function three() {
    const made = await setup(cleanups)
    const { ctx, sarah, james, project } = made
    const fees = await say(ctx, {
      parties: [person(sarah, 'to'), person(james, 'bcc')],
      subject: 'Fees',
      occurredAt: at(1),
      projectId: project,
    })
    await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from'), person(james, 'cc')],
      subject: 'Re: Fees',
      occurredAt: at(5),
      threadId: fees.threadId,
    })
    await say(ctx, {
      channel: 'call',
      parties: [person(james)],
      subject: 'Quick call',
      occurredAt: at(9),
    })
    return made
  }

  it('keep a thread when one of its messages meets all of them', async () => {
    const { ctx, sarah, james, project } = await three()
    const list = async (query: string) => titles(await threads(ctx, query))
    expect(await list(`with=person:${sarah.id}`)).toEqual(['Fees'])
    expect(await list(`with=person:${james.id}`)).toEqual(['Quick call', 'Fees'])
    expect(await list(`with=person:${james.id}&as=cc`)).toEqual(['Fees'])
    expect(await list(`with=person:${james.id}&as=from`)).toEqual([])
    // The earlier message is enough, though the thread's last is received.
    expect(await list('direction=sent&channel=email')).toEqual(['Fees'])
    // But one and the same message must meet every filter.
    expect(await list('direction=received&channel=call')).toEqual([])
    expect(await list(`projectId=${project}`)).toEqual(['Fees'])
    expect(await list('from=2026-10-05&to=2026-10-05')).toEqual(['Fees'])
    expect(await list('from=2026-10-06&to=2026-10-08')).toEqual([])
    expect((await threads(ctx, 'channel=call')).total).toBe(1)
    expect((await call(ctx, 'GET', '/communication/threads?as=cc')).statusCode).toBe(400)
  })

  it('say where the one filtered by stood, and when that was only Bcc', async () => {
    const { ctx, sarah, james } = await three()
    const roles = async (id: string) =>
      (await threads(ctx, `with=person:${id}`)).threads.map((t) => [t.title, t.partyRole])
    expect(await roles(sarah.id)).toEqual([['Fees', { role: 'from', bccOnly: false }]])
    expect(await roles(james.id)).toEqual([
      ['Quick call', { role: null, bccOnly: false }],
      ['Fees', { role: 'cc', bccOnly: false }],
    ])
    await say(ctx, {
      parties: [address('a@example.org'), person(james, 'bcc')],
      subject: 'Blind',
      occurredAt: at(12),
    })
    expect((await roles(james.id))[0]).toEqual(['Blind', { role: 'bcc', bccOnly: true }])
  })

  it('offers everyone on a thread, with how many they are on', async () => {
    const { ctx } = await three()
    const all = await ok<ThreadPartiesResponse>(ctx, '/communication/parties')
    expect(all.parties.map((p) => [p.party.name, p.threads])).toEqual([
      ['James Okoro', 2],
      ['Sarah Whitfield', 1],
    ])
    const some = await ok<ThreadPartiesResponse>(ctx, '/communication/parties?q=whit')
    expect(some.parties.map((p) => p.party.name)).toEqual(['Sarah Whitfield'])
  })
})

describe('a thread', () => {
  it('is read with its messages, its people and the name it was given', async () => {
    const { ctx, sarah, james } = await setup(cleanups)
    const first = await say(ctx, {
      parties: [person(sarah, 'to'), person(james, 'cc')],
      subject: 'Fees',
      occurredAt: at(1),
    })
    await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from')],
      subject: 'Re: Fees',
      occurredAt: at(2),
      threadId: first.threadId,
    })
    const read = await thread(ctx, first.threadId)
    expect(read.startedAt).toBe(at(1))
    expect(read.messages.map((m) => m.subject)).toEqual(['Fees', 'Re: Fees'])
    expect(read.people.map((p) => [p.name, p.role])).toEqual([
      ['Sarah Whitfield', 'from'],
      ['James Okoro', 'cc'],
    ])
    expect([read.thread.title, read.thread.customTitle]).toEqual(['Fees', null])

    const renamed = await call(ctx, 'PATCH', `/communication/threads/${first.threadId}`, {
      title: 'The fee estimate',
    })
    expect(renamed.statusCode, renamed.body).toBe(200)
    expect((await threads(ctx)).threads[0]).toMatchObject({
      title: 'The fee estimate',
      customTitle: 'The fee estimate',
    })
  })

  it('takes a message in and lets one out, and goes with its last message', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const to = [person(sarah, 'to')]
    const first = await say(ctx, { parties: to, subject: 'One', occurredAt: at(1) })
    const second = await say(ctx, { parties: to, subject: 'Two', occurredAt: at(2) })

    const joined = await patch(ctx, second.id, { threadId: first.threadId })
    expect(joined.threadId).toBe(first.threadId)
    expect((await threads(ctx)).total).toBe(1)
    expect((await call(ctx, 'GET', `/communication/threads/${second.threadId}`)).statusCode).toBe(
      404,
    )

    const out = await patch(ctx, second.id, { threadId: null })
    expect(out.threadId).not.toBe(first.threadId)
    expect((await threads(ctx)).total).toBe(2)
    // Alone already: nothing to move out of.
    expect((await patch(ctx, second.id, { threadId: null })).threadId).toBe(out.threadId)

    const events = await ctx.db.execute(sql`
      select count(*)::int as n from events
      where object_id = ${second.id} and type = 'thread_changed'`)
    expect((events.rows[0] as { n: number }).n).toBe(2)

    expect((await call(ctx, 'DELETE', `/communication/${second.id}`)).statusCode).toBe(200)
    expect((await call(ctx, 'GET', `/communication/threads/${out.threadId}`)).statusCode).toBe(404)
  })

  it('is closed to another account', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const mine = await say(ctx, { parties: [person(sarah, 'to')], subject: 'Mine' })
    const other = await secondUser(ctx)
    expect((await threads(other)).total).toBe(0)
    expect((await call(other, 'GET', `/communication/threads/${mine.threadId}`)).statusCode).toBe(
      404,
    )
    const intrude = await log(other, {
      direction: 'sent',
      channel: 'email',
      threadId: mine.threadId,
      parties: [address('a@example.org')],
    })
    expect(intrude.statusCode).toBe(404)
  })

  it('carries a reply’s roles round, without the Bcc', async () => {
    const { ctx, sarah, james } = await setup(cleanups)
    const got = await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from'), address('me.too@example.org', 'cc')],
      meAs: 'to',
      subject: 'Draft',
      occurredAt: at(1),
    })
    const res = await call(ctx, 'POST', `/communication/${got.id}/reply`, {
      awaitingReply: true,
    })
    expect(res.statusCode, res.body).toBe(201)
    const reply = res.json() as CommunicationResponse
    expect([reply.direction, reply.meAs, reply.followUpOn]).toEqual(['sent', null, '2026-10-27'])
    expect(reply.parties.map((p) => [p.name, p.role])).toEqual([
      ['Sarah Whitfield', 'to'],
      ['me.too@example.org', 'cc'],
    ])
    const blind = await say(ctx, {
      parties: [person(sarah, 'to'), person(james, 'bcc')],
      occurredAt: at(2),
    })
    const back = await call(ctx, 'POST', `/communication/${blind.id}/reply`, {})
    expect((back.json() as CommunicationResponse).parties.map((p) => p.name)).toEqual([
      'Sarah Whitfield',
    ])
  })
})

describe('what is suggested', () => {
  it('a thread with the same subject and someone in common', async () => {
    const { ctx, sarah, james } = await setup(cleanups)
    const first = await say(ctx, { parties: [person(sarah, 'to')], subject: 'Fees' })
    const suggest = async (subject: string, who: string) =>
      (
        await ok<ThreadSuggestionResponse>(
          ctx,
          `/communication/suggestions/thread?subject=${encodeURIComponent(subject)}&parties=person:${who}`,
        )
      ).thread?.id ?? null
    expect(await suggest('Re: RE: fees ', sarah.id)).toBe(first.threadId)
    expect(await suggest('Fwd: Fees', sarah.id)).toBe(first.threadId)
    expect(await suggest('Fees', james.id)).toBeNull()
    expect(await suggest('Deposit', sarah.id)).toBeNull()
  })

  it('where a message could be added: the same people first, the same subject at their head', async () => {
    const { ctx, sarah, james } = await setup(cleanups)
    const make = (who: typeof sarah, subject: string, day: number) =>
      say(ctx, { parties: [person(who, 'to')], subject, occurredAt: at(day) })
    await make(sarah, 'Fees', 1)
    await make(sarah, 'Deposit', 3)
    await make(james, 'Unrelated', 4)
    const loose = await make(sarah, 'Re: Fees', 5)

    const choices = async (query = '') =>
      ok<ThreadChoicesResponse>(
        ctx,
        `/communication/suggestions/threads?messageId=${loose.id}${query}`,
      )
    const found = await choices()
    expect(found.sameParty.map((c) => [c.thread.title, c.sameSubject])).toEqual([
      ['Fees', true],
      ['Deposit', false],
    ])
    expect(found.others.map((c) => c.thread.title)).toEqual(['Unrelated'])
    expect(found.more).toBe(0)
    const searched = await choices('&q=okoro')
    expect([searched.sameParty, searched.others.map((c) => c.thread.title)]).toEqual([
      [],
      ['Unrelated'],
    ])
  })

  it('the one person an address belongs to, and turns its records into that person', async () => {
    const { ctx, james } = await setup(cleanups)
    const lena = await createPerson(ctx, {
      name: 'Lena Fischer',
      channels: [{ kind: 'email', value: 'lena@example.org' }],
    })
    const who = (value: string) =>
      ok<AddressPersonResponse>(ctx, `/communication/suggestions/person?address=${value}`)
    expect((await who('LENA@example.org')).person).toMatchObject({ name: 'Lena Fischer' })
    expect((await who('nobody@example.org')).person).toBeNull()

    const alone = await say(ctx, { parties: [address('old@example.org')], occurredAt: at(1) })
    // James is on this one already, as a lesser party: the two become one.
    const both = await say(ctx, {
      parties: [address('old@example.org'), person(james, 'cc')],
      occurredAt: at(2),
    })
    const res = await call(ctx, 'POST', '/communication/addresses/assign', {
      address: 'Old@example.org',
      personId: james.id,
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({ messages: 2 })
    const parties = async (id: string) =>
      (await ok<CommunicationResponse>(ctx, `/communication/${id}`)).parties
    expect(await parties(alone.id)).toMatchObject([
      { type: 'person', name: 'James Okoro', role: 'to', address: 'old@example.org' },
    ])
    expect(await parties(both.id)).toMatchObject([
      { type: 'person', role: 'to', address: 'Old@example.org' },
    ])
    expect(await parties(both.id)).toHaveLength(1)
    expect(lena.id).toBeTruthy()
  })

  it('adds the address to the person’s email channels, once', async () => {
    const { ctx } = await setup(cleanups)
    const lena = await createPerson(ctx, {
      name: 'Lena Fischer',
      channels: [{ kind: 'phone', value: '+44 20 7946 0000' }],
    })
    await say(ctx, { parties: [address('l.fischer@example.org')] })
    const assign = async (value: string) => {
      const res = await call(ctx, 'POST', '/communication/addresses/assign', {
        address: value,
        personId: lena.id,
      })
      expect(res.statusCode, res.body).toBe(200)
    }
    const channels = async () =>
      (await ok<PersonResponse>(ctx, `/people/${lena.id}`)).channels.map((c) => [c.kind, c.value])
    await assign('l.fischer@example.org')
    await assign('L.Fischer@Example.org')
    expect(await channels()).toEqual([
      ['phone', '+44 20 7946 0000'],
      ['email', 'l.fischer@example.org'],
    ])
    const found = await ok<AddressPersonResponse>(
      ctx,
      '/communication/suggestions/person?address=l.fischer@example.org',
    )
    expect(found.person?.id).toBe(lena.id)
  })

  it('changes nothing when the person has no room for another channel', async () => {
    const { ctx } = await setup(cleanups)
    const full = await createPerson(ctx, {
      name: 'Full Up',
      channels: Array.from({ length: 20 }, (_, i) => ({
        kind: 'email' as const,
        value: `a${i}@example.org`,
      })),
    })
    const sent = await say(ctx, { parties: [address('new@example.org')] })
    const res = await call(ctx, 'POST', '/communication/addresses/assign', {
      address: 'new@example.org',
      personId: full.id,
    })
    expect(res.statusCode, res.body).toBe(422)
    const after = await ok<CommunicationResponse>(ctx, `/communication/${sent.id}`)
    expect(after.parties.map((p) => p.type)).toEqual(['address'])
  })
})

describe('found and counted elsewhere', () => {
  it('search finds a message by an address or a name on it, and says its thread', async () => {
    const { ctx, sarah } = await setup(cleanups)
    await say(ctx, { parties: [person(sarah, 'to')], subject: 'Fees' })
    await say(ctx, { parties: [address('desk@example.org')], subject: 'Parking' })
    const found = async (q: string) => {
      const res = await ok<{ groups: { type: string; items: { title: string }[] }[] }>(
        ctx,
        `/search?q=${encodeURIComponent(q)}`,
      )
      return res.groups.find((g) => g.type === 'communication')?.items.map((i) => i.title) ?? []
    }
    expect(await found('Whitfield')).toEqual(['Fees'])
    expect(await found('desk@')).toEqual(['Parking'])
    expect(await found('Parking')).toEqual(['Parking'])
  })

  it('counts From, To and Cc as being in touch, and Bcc not', async () => {
    const { ctx, sarah, james } = await setup(cleanups)
    await say(ctx, {
      parties: [person(sarah, 'to'), person(james, 'bcc')],
      occurredAt: at(3),
    })
    const touch = async (id: string) =>
      (await ok<{ lastInTouch: string | null }>(ctx, `/people/${id}/touch`)).lastInTouch
    expect(await touch(sarah.id)).toBe('2026-10-03')
    expect(await touch(james.id)).toBeNull()
  })
})
