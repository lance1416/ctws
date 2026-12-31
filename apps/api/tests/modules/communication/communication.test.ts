import type { AwaitingRow, CommunicationResponse, OrganisationInTouch } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createOrganisation } from '../../helpers/builders'
import type { Harness } from '../../helpers/harness'
import {
  at,
  call,
  log,
  NOW,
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
 * Exchanges logged by hand, kept in threads. A thread waits while its last message is a sent one
 * asking for a reply, and surfaces on Today when the follow-up day comes; the overview says which
 * organisations were in touch lately and what is next with each.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const view = <T>(ctx: Harness, which: string) => ok<T>(ctx, `/communication?view=${which}`)
const waiting = async (ctx: Harness, which = 'awaiting') =>
  (await view<{ awaiting: AwaitingRow[] }>(ctx, which)).awaiting

describe('the list of threads', () => {
  it('neither repeats nor skips a thread when a message is logged while the reader scrolls', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const day = (n: number) =>
      say(ctx, { parties: [person(sarah, 'to')], occurredAt: at(n), subject: `Day ${n}` })
    for (const n of [1, 2, 3, 4]) await day(n)

    const first = await threads(ctx, 'limit=2')
    expect(titles(first)).toEqual(['Day 4', 'Day 3'])
    expect(first.total).toBe(4)
    // Something is said between the two reads: an offset would now show Day 3 again.
    await day(5)
    const rest = await threads(ctx, `limit=2&cursor=${first.page.nextCursor}`)
    expect(titles(rest)).toEqual(['Day 2', 'Day 1'])
    expect(rest.page.nextCursor).toBeNull()

    expect((await call(ctx, 'GET', '/communication/threads?cursor=2')).statusCode).toBe(400)
  })
})

describe('logging an exchange', () => {
  it('names its parties in order, defaults to now, and shows on their timelines', async () => {
    const { ctx, harbour, sarah, project } = await setup(cleanups)
    const sent = await say(ctx, {
      parties: [person(sarah, 'to'), { type: 'organisation', id: harbour.id }],
      subject: 'Initial enquiry',
      body: 'Could you take on a tenancy dispute?',
      projectId: project,
    })
    expect(sent.occurredAt).toBe(NOW.toISOString())
    expect(sent.parties.map((p) => [p.name, p.role])).toEqual([
      ['Sarah Whitfield', 'to'],
      ['Harbour & Lane LLP', null],
    ])
    expect(sent.projectName).toBe('Find a lawyer')
    expect(sent.awaitingReply).toBe(false)

    for (const [type, id] of [
      ['organisation', harbour.id],
      ['person', sarah.id],
      ['project', project],
    ]) {
      const tl = await ok<{ entries: { kind: string }[] }>(ctx, `/timeline?type=${type}&id=${id}`)
      expect(
        tl.entries.map((e) => e.kind),
        type,
      ).toContain('message')
    }
  })

  it('takes an address that is nobody yet, once however it is written', async () => {
    const { ctx } = await setup(cleanups)
    const sent = await say(ctx, {
      parties: [
        { type: 'address', address: 'desk@example.org', label: 'Front desk', role: 'to' },
        { type: 'address', address: 'Desk@Example.org', role: 'cc' },
      ],
    })
    expect(sent.parties).toEqual([
      {
        type: 'address',
        address: 'desk@example.org',
        label: 'Front desk',
        name: 'Front desk',
        role: 'to',
      },
    ])
  })

  it('refuses a received message that waits, and a party nobody can see', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const waits = await log(ctx, {
      direction: 'received',
      channel: 'email',
      parties: [person(sarah, 'from')],
      awaitingReply: true,
    })
    expect(waits.statusCode).toBe(400)
    const nobody = await log(ctx, {
      direction: 'sent',
      channel: 'email',
      parties: [{ type: 'person', id: '00000000-0000-7000-8000-000000000009', role: 'to' }],
    })
    expect(nobody.statusCode).toBe(404)
  })

  it('refuses roles that do not fit the message', async () => {
    const { ctx, sarah, james } = await setup(cleanups)
    const bad = [
      // A received email says who it is from, and only one can.
      { direction: 'received', channel: 'email', parties: [person(sarah)] },
      { direction: 'sent', channel: 'email', parties: [person(sarah, 'from')] },
      { direction: 'sent', channel: 'call', parties: [person(sarah, 'to')] },
      { direction: 'sent', channel: 'email', meAs: 'cc', parties: [person(james, 'to')] },
    ]
    for (const body of bad) {
      expect((await log(ctx, body)).statusCode, JSON.stringify(body)).toBe(400)
    }
  })

  it('takes a change without parties on an email recorded with no From', async () => {
    const { ctx, james, sarah } = await setup(cleanups)
    const message = await say(ctx, {
      direction: 'received',
      parties: [person(james, 'from'), person(sarah, 'cc')],
    })
    // As the move to threads leaves a received email with two people: neither has a role.
    await ctx.db.execute(
      sql`update communication_parties set role = null where communication_id = ${message.id}`,
    )
    const patch = (body: object) => call(ctx, 'PATCH', `/communication/${message.id}`, body)
    for (const change of [
      { body: 'What she wrote' },
      { meAs: null },
      { meAs: 'cc' },
      { direction: 'received', channel: 'email', meAs: 'bcc' },
    ]) {
      const res = await patch(change)
      expect(res.statusCode, `${JSON.stringify(change)} ${res.body}`).toBe(200)
    }
    // Parties that are sent, and a change of what the message is, are judged as ever.
    const unnamed = [person(james), person(sarah)]
    expect((await patch({ parties: unnamed })).statusCode).toBe(422)
    expect((await patch({ direction: 'sent', meAs: null })).statusCode).toBe(422)
  })

  it('keeps who stood where while an email is a call, and says it of nobody meanwhile', async () => {
    const { ctx, james, sarah, harbour } = await setup(cleanups)
    for (const [direction, parties] of [
      ['received', [person(james, 'from'), person(sarah, 'cc')]],
      ['sent', [person(james, 'to'), person(sarah, 'bcc')]],
    ] as const) {
      const message = await say(ctx, { direction, parties: [...parties, organisation(harbour.id)] })
      const patch = async (body: object) => {
        const res = await call(ctx, 'PATCH', `/communication/${message.id}`, body)
        expect(res.statusCode, res.body).toBe(200)
        return res.json<CommunicationResponse>()
      }
      const roles = (m: CommunicationResponse) => m.parties.map((p) => p.role)
      const stood = [...parties.map((p) => p.role), null]
      const asCall = await patch({ channel: 'call' })
      expect(roles(asCall)).toEqual([null, null, null])
      expect(asCall.parties[2]).toMatchObject({ id: harbour.id })
      expect(roles(await patch({ channel: 'in_person' }))).toEqual([null, null, null])
      expect(roles(await patch({ channel: 'email' }))).toEqual(stood)
    }
  })

  it('makes up no sender for a call that becomes an email with no roles kept', async () => {
    const { ctx, james, sarah } = await setup(cleanups)
    const message = await say(ctx, {
      direction: 'received',
      channel: 'call',
      parties: [person(james), person(sarah)],
    })
    const patch = (body: object) => call(ctx, 'PATCH', `/communication/${message.id}`, body)
    const email = (await patch({ channel: 'email' })).json<CommunicationResponse>()
    expect(email.parties.map((p) => p.role)).toEqual(['to', 'to'])
    // Sent back as it is, as Undo of a change to it does; with a sender named, as ever.
    expect((await patch({ parties: [person(james, 'to')] })).statusCode).toBe(200)
    expect((await patch({ parties: [person(james, 'from')] })).statusCode).toBe(200)
    // An organisation alone with no place would read as the sender.
    const firm = await createOrganisation(ctx, { name: 'Alone Ltd' })
    expect((await patch({ parties: [organisation(firm.id)] })).statusCode).toBe(422)
  })
})

describe('waiting for a reply', () => {
  it('follows up five days on by default, and stops when the reply is logged', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const sent = await say(ctx, {
      parties: [person(sarah, 'to')],
      subject: 'Fee estimate',
      awaitingReply: true,
    })
    expect(sent.followUpOn).toBe('2026-10-27')

    // Not due yet: on the awaiting list, not on today's follow-ups.
    expect((await waiting(ctx)).map((r) => r.id)).toEqual([sent.id])
    expect(await waiting(ctx, 'followups')).toEqual([])

    // "Later" moves the day; a day already past makes it due.
    const later = await call(ctx, 'PATCH', `/communication/${sent.id}`, {
      followUpOn: '2026-10-21',
    })
    expect(later.statusCode, later.body).toBe(200)
    expect(
      (await waiting(ctx, 'followups')).map((r) => [
        r.id,
        r.threadTitle,
        r.messageCount,
        r.waitingDays,
        r.daysToFollowUp,
      ]),
    ).toEqual([[sent.id, 'Fee estimate', 1, 0, -1]])

    const reply = await call(ctx, 'POST', `/communication/${sent.id}/reply`, {
      body: 'Happy to help; see the attached estimate.',
    })
    expect(reply.statusCode, reply.body).toBe(201)
    const received = reply.json() as CommunicationResponse
    expect([received.direction, received.subject, received.threadId]).toEqual([
      'received',
      'Fee estimate',
      sent.threadId,
    ])
    expect(received.parties.map((p) => [p.name, p.role])).toEqual([['Sarah Whitfield', 'from']])

    const after = await ok<CommunicationResponse>(ctx, `/communication/${sent.id}`)
    expect([after.awaitingReply, after.followUpOn, after.answeredAt]).toEqual([
      false,
      null,
      received.occurredAt,
    ])
    expect(await waiting(ctx)).toEqual([])
    expect((await thread(ctx, sent.threadId)).thread).toMatchObject({
      awaiting: null,
      yourTurn: true,
      messageCount: 2,
    })
  })

  it('reads only the last message of a thread', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const first = await say(ctx, {
      parties: [person(sarah, 'to')],
      occurredAt: at(10),
      awaitingReply: true,
      followUpOn: '2026-10-15',
    })
    // A second message of mine, not asking for anything, ends the wait.
    const second = await say(ctx, {
      parties: [person(sarah, 'to')],
      occurredAt: at(11),
      threadId: first.threadId,
    })
    expect(await waiting(ctx)).toEqual([])
    expect(
      (await thread(ctx, first.threadId)).messages.map((m) => [m.awaitingReply, m.followUpOn]),
    ).toEqual([
      [false, null],
      [false, null],
    ])
    // Gone again, the first is the last and waits as before.
    expect((await call(ctx, 'DELETE', `/communication/${second.id}`)).statusCode).toBe(200)
    expect((await waiting(ctx)).map((r) => r.id)).toEqual([first.id])
  })

  it('keeps the follow-up day when an answered message is saved as it was read', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const sent = await say(ctx, {
      parties: [person(sarah, 'to')],
      subject: 'Fees',
      occurredAt: at(10),
      awaitingReply: true,
      followUpOn: '2026-10-25',
    })
    const reply = await call(ctx, 'POST', `/communication/${sent.id}/reply`, {})
    const read = await ok<CommunicationResponse>(ctx, `/communication/${sent.id}`)
    // An edit form sends back what it was given.
    const saved = await call(ctx, 'PATCH', `/communication/${sent.id}`, {
      subject: 'Fee estimate',
      awaitingReply: read.awaitingReply,
      followUpOn: read.followUpOn,
    })
    expect(saved.statusCode, saved.body).toBe(200)
    // The reply was logged by mistake: the wait is as it was.
    const gone = (reply.json() as CommunicationResponse).id
    expect((await call(ctx, 'DELETE', `/communication/${gone}`)).statusCode).toBe(200)
    expect((await waiting(ctx)).map((r) => [r.id, r.awaitingReply, r.followUpOn])).toEqual([
      [sent.id, true, '2026-10-25'],
    ])
  })

  it('lists those that wait soonest first, whenever their messages were', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const wait = (subject: string, day: number, followUpOn: string) =>
      say(ctx, {
        parties: [person(sarah, 'to')],
        subject,
        occurredAt: at(day),
        awaitingReply: true,
        followUpOn,
      })
    await wait('Later', 12, '2026-10-30')
    await wait('Sooner', 2, '2026-10-20')
    await say(ctx, { parties: [person(sarah, 'to')], subject: 'Not waiting', occurredAt: at(20) })

    const list = await threads(ctx, 'awaiting=true&limit=1')
    expect(titles(list)).toEqual(['Sooner', 'Later'])
    expect([list.total, list.page.nextCursor]).toEqual([2, null])
    expect(list.threads[0]!.awaiting).toMatchObject({
      followUpOn: '2026-10-20',
      waitingDays: 20,
      daysToFollowUp: -2,
    })
  })
})

describe('the overview', () => {
  it('lists each organisation in touch once, with its last exchange and what is next', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal', type: 'Law firm' })
    const clifford = await createOrganisation(ctx, { name: 'Clifford Rowe LLP', type: 'Law firm' })
    const to = [person(sarah, 'to')]
    const from = [person(sarah, 'from')]

    // Harbour & Lane: two threads through Sarah (who works there), the latest waiting.
    const enquiry = await say(ctx, { parties: to, subject: 'Enquiry', occurredAt: at(10) })
    await say(ctx, {
      direction: 'received',
      parties: from,
      subject: 'Re: Enquiry',
      occurredAt: at(12),
      threadId: enquiry.threadId,
    })
    await say(ctx, {
      parties: to,
      subject: 'Engagement letter',
      occurredAt: at(20),
      awaitingReply: true,
      followUpOn: '2026-10-26',
    })
    // Morrow Legal: an enquiry nine days ago with no reply and no follow-up set.
    await say(ctx, {
      parties: [{ type: 'organisation', id: morrow.id, role: 'to' }],
      subject: 'Enquiry',
      occurredAt: at(13),
    })
    // Clifford Rowe: replied that they are not taking clients: mine to answer or close.
    const asked = await say(ctx, {
      parties: [{ type: 'organisation', id: clifford.id, role: 'to' }],
      subject: 'Enquiry',
      occurredAt: at(8),
    })
    await say(ctx, {
      direction: 'received',
      parties: [{ type: 'organisation', id: clifford.id, role: 'from' }],
      subject: 'Not taking new clients',
      occurredAt: at(9),
      threadId: asked.threadId,
    })

    const overview = await view<{ inTouch: OrganisationInTouch[]; inTouchTotal: number }>(
      ctx,
      'overview',
    )
    expect(overview.inTouchTotal).toBe(3)
    expect(
      overview.inTouch.map((o) => [o.organisationName, o.lastContact.subject, o.next]),
    ).toEqual([
      [
        'Harbour & Lane LLP',
        'Engagement letter',
        { kind: 'follow-up', on: '2026-10-26', late: false },
      ],
      ['Morrow Legal', 'Enquiry', { kind: 'no-reply', days: 9 }],
      [
        'Clifford Rowe LLP',
        'Not taking new clients',
        { kind: 'your-turn', channel: 'email', on: null },
      ],
    ])
    expect(overview.inTouch[0]?.peopleCount).toBe(1)
  })
})
