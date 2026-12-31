import type {
  CommunicationResponse,
  ConnectionsResponse,
  MeetingListResponse,
  MeetingOccurrence,
  ReadingItemResponse,
  timelineResponse,
} from '@ctws/contracts'
import type { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson, createReading } from '../helpers/builders'
import { type Harness, secondUser } from '../helpers/harness'
import {
  at,
  call,
  log,
  ok,
  organisation,
  person,
  say,
  setup as withPeople,
  thread,
  threads,
} from '../modules/communication/helpers'

/**
 * What was written down goes on saying who it was with once they are deleted: the name, marked as
 * deleted, and nobody else in their place. The clock is 2026-10-22, 09:10 in London.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})
const setup = () => withPeople(cleanups)

type Timeline = z.infer<typeof timelineResponse>

const gone = async (ctx: Harness, url: string) => {
  const res = await call(ctx, 'DELETE', url)
  expect(res.statusCode, res.body).toBe(200)
}
const message = (ctx: Harness, id: string) => ok<CommunicationResponse>(ctx, `/communication/${id}`)
/** Each party as its place, its name and whether it is deleted. */
const who = (m: Pick<CommunicationResponse, 'parties'>) =>
  m.parties.map((p) => [p.role, p.name, p.type !== 'address' && p.deleted === true])

describe('a message', () => {
  it('is still from who sent it, not from who was in Cc', async () => {
    const { ctx, sarah, james } = await setup()
    const m = await say(ctx, {
      direction: 'received',
      subject: 'Onsite schedule',
      parties: [person(sarah, 'from'), person(james, 'cc')],
      occurredAt: at(20),
    })
    await gone(ctx, `/people/${sarah.id}`)

    const read = await message(ctx, m.id)
    expect(who(read)).toEqual([
      ['from', 'Sarah Whitfield', true],
      ['cc', 'James Okoro', false],
    ])
    expect(read.parties[0]).toMatchObject({ id: sarah.id, initials: 'SW', avatarId: null })
    const [row] = (await threads(ctx)).threads
    expect(row!.otherParty).toMatchObject({ party: { name: 'Sarah Whitfield', deleted: true } })
    // Someone else is on it, so it still waits for me.
    expect(row!.yourTurn).toBe(true)
    const onJames = await ok<Timeline>(ctx, `/timeline?type=person&id=${james.id}`)
    expect(onJames.entries.flatMap((e) => (e.kind === 'message' ? [who(e.message)] : []))).toEqual([
      [
        ['from', 'Sarah Whitfield', true],
        ['cc', 'James Okoro', false],
      ],
    ])
  })

  it('keeps an organisation, and To, Cc and Bcc', async () => {
    const { ctx, harbour, sarah, james } = await setup()
    const m = await say(ctx, {
      parties: [organisation(harbour.id, 'to'), person(sarah, 'cc'), person(james, 'bcc')],
    })
    await gone(ctx, `/organisations/${harbour.id}`)
    await gone(ctx, `/people/${james.id}`)
    expect(who(await message(ctx, m.id))).toEqual([
      ['to', 'Harbour & Lane LLP', true],
      ['cc', 'Sarah Whitfield', false],
      ['bcc', 'James Okoro', true],
    ])
  })

  it('with no one else on it is nobody’s turn, keeps its title and cannot be answered', async () => {
    const { ctx, james } = await setup()
    const m = await say(ctx, {
      direction: 'received',
      channel: 'call',
      parties: [person(james)],
      occurredAt: at(21),
    })
    expect((await threads(ctx)).threads[0]!.yourTurn).toBe(true)
    await gone(ctx, `/people/${james.id}`)
    const [row] = (await threads(ctx)).threads
    expect(row).toMatchObject({ yourTurn: false, awaiting: null })
    expect(row!.otherParty.party).toMatchObject({ name: 'James Okoro', deleted: true })
    const reply = await call(ctx, 'POST', `/communication/${m.id}/reply`, { body: 'Hello' })
    expect(reply.statusCode).toBe(409)
    // Found by the name, in the list, in the search and in the choices of "With".
    expect((await threads(ctx, 'q=okoro')).threads).toHaveLength(1)
    expect((await threads(ctx, `with=person:${james.id}`)).threads).toHaveLength(1)
    const parties = await ok<{ parties: { party: { name: string } }[] }>(
      ctx,
      '/communication/parties?q=okoro',
    )
    expect(parties.parties.map((p) => p.party.name)).toEqual(['James Okoro'])
  })

  it('is answered to those still here', async () => {
    const { ctx, sarah, james } = await setup()
    const m = await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from'), person(james, 'to')],
    })
    await gone(ctx, `/people/${sarah.id}`)
    const reply = await call(ctx, 'POST', `/communication/${m.id}/reply`, { body: 'Hello' })
    expect(reply.statusCode, reply.body).toBe(201)
    expect(who(reply.json())).toEqual([['to', 'James Okoro', false]])
    // Nobody can write a new one to someone deleted.
    const to = { direction: 'sent', channel: 'email', parties: [person(sarah, 'to')] }
    expect((await log(ctx, to)).statusCode).toBe(404)
    expect((await call(ctx, 'POST', `/communication/${m.id}/reply`, to)).statusCode).toBe(404)
  })

  it('keeps them through a change to the others, and takes them back', async () => {
    const { ctx, sarah, james } = await setup()
    const m = await say(ctx, {
      direction: 'received',
      parties: [person(sarah, 'from'), person(james, 'cc')],
    })
    await gone(ctx, `/people/${sarah.id}`)
    const url = `/communication/${m.id}`
    const change = async (parties: object[]) => {
      const res = await call(ctx, 'PATCH', url, { parties })
      expect(res.statusCode, res.body).toBe(200)
      return who(res.json())
    }
    expect(await change([person(sarah, 'from')])).toEqual([['from', 'Sarah Whitfield', true]])
    expect(await change([person(james, 'from')])).toEqual([['from', 'James Okoro', false]])
    expect(await change([person(sarah, 'from'), person(james, 'cc')])).toEqual([
      ['from', 'Sarah Whitfield', true],
      ['cc', 'James Okoro', false],
    ])
  })

  it('waits for nobody on any page once those left on it are deleted', async () => {
    const { ctx, harbour, sarah, james, project } = await setup()
    const m = await say(ctx, {
      direction: 'received',
      channel: 'call',
      parties: [person(sarah), organisation(harbour.id)],
      turn: 'me',
      followUpOn: '2026-10-22',
      projectId: project,
    })
    const url = `/communication/${m.id}`
    const waits = async () => {
      const [row] = (await threads(ctx)).threads
      const list = async (query: string) =>
        (await ok<{ awaiting: unknown[] }>(ctx, `/communication?${query}`)).awaiting.length
      const { groups } = await ok<ConnectionsResponse>(
        ctx,
        `/connections?type=project&id=${project}`,
      )
      const shown = groups.flatMap((g) => g.items).find((i) => i.type === 'communication')
      return {
        thread: [row!.yourTurn, row!.awaiting?.turn],
        connection: shown && [shown.yourTurn, shown.awaiting?.turn],
        followUps: await list('view=followups&to=2026-12-31'),
        next: JSON.stringify(await ok(ctx, '/communication?view=last-contacts')).includes(
          '2026-10-22"',
        ),
      }
    }
    const mine = { thread: [true, 'me'], connection: [true, 'me'], followUps: 1, next: true }
    const nobodys = {
      thread: [false, undefined],
      connection: [false, undefined],
      followUps: 0,
      next: false,
    }
    const change = async (body: object) => {
      const res = await call(ctx, 'PATCH', url, body)
      expect(res.statusCode, res.body).toBe(200)
    }
    await gone(ctx, `/people/${sarah.id}`)
    expect(await waits()).toEqual(mine)
    // The last one still here taken off it, and put back as Undo does.
    await change({ parties: [person(sarah)] })
    expect(await waits()).toEqual(nobodys)
    const back = { parties: [person(sarah), organisation(harbour.id)] }
    await change({ ...back, turn: 'me', followUpOn: '2026-10-22' })
    expect(await waits()).toEqual(mine)
    // Someone else on it still waits, whoever goes.
    await change({ parties: [person(james), organisation(harbour.id)] })
    await gone(ctx, `/organisations/${harbour.id}`)
    expect((await waits()).thread).toEqual([true, 'me'])
    await gone(ctx, `/people/${james.id}`)
    expect(await waits()).toEqual(nobodys)
  })

  it('takes no one another account deleted', async () => {
    const { ctx, james } = await setup()
    const theirs = await secondUser(ctx, 'theirs@example.com')
    const stranger = await createPerson(theirs, { name: 'Their Friend' })
    await gone(theirs, `/people/${stranger.id}`)
    const m = await say(ctx, { parties: [person(james, 'to')] })
    const res = await call(ctx, 'PATCH', `/communication/${m.id}`, {
      parties: [person(james, 'to'), person(stranger, 'cc')],
    })
    expect(res.statusCode).toBe(404)
  })

  it('is no connection to a thing that is gone', async () => {
    const { ctx, sarah, james } = await setup()
    const m = await say(ctx, { parties: [person(sarah, 'to'), person(james, 'to')] })
    await gone(ctx, `/people/${sarah.id}`)
    const read = await ok<ConnectionsResponse>(ctx, `/connections?type=communication&id=${m.id}`)
    expect(read.groups.flatMap((g) => g.items.map((i) => i.title))).toEqual(['James Okoro'])
    expect(read.total).toBe(1)
  })

  it('stays with the organisation another is merged into', async () => {
    const { ctx, harbour, sarah } = await setup()
    const other = (await call(ctx, 'POST', '/organisations', { name: 'Harbour' })).json()
    const m = await say(ctx, {
      direction: 'received',
      parties: [organisation(other.id, 'from'), person(sarah, 'cc')],
    })
    await gone(ctx, `/people/${sarah.id}`)
    const merged = await call(ctx, 'POST', `/organisations/${other.id}/merge`, {
      into: harbour.id,
    })
    expect(merged.statusCode, merged.body).toBe(200)
    expect(who(await message(ctx, m.id))).toEqual([
      ['from', 'Harbour & Lane LLP', false],
      ['cc', 'Sarah Whitfield', true],
    ])
    expect((await thread(ctx, m.threadId)).messages).toHaveLength(1)
  })
})

describe('a meeting', () => {
  const weekly = {
    title: 'Weekly review',
    startsLocal: '2026-10-05T10:00',
    timeZone: 'Europe/London',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  }
  const dates = async (ctx: Harness, id: string) =>
    (
      await ok<{ occurrences: MeetingOccurrence[] }>(
        ctx,
        `/meetings/${id}/occurrences?from=2026-10-01&to=2026-11-03&parts=all`,
      )
    ).occurrences.map((o) => [
      o.recurrenceId.slice(5, 10),
      o.attendees.map((a) => a.name),
      o.deletedAttendees.map((a) => a.name),
    ])

  it('already held keeps who was there; one to come loses them', async () => {
    const { ctx, sarah, james } = await setup()
    const { meetingId: id } = await createMeeting(ctx, {
      ...weekly,
      attendeeIds: [sarah.id, james.id],
    })
    await gone(ctx, `/people/${sarah.id}`)
    const [james_, both] = [['James Okoro'], ['Sarah Whitfield']]
    const expected = [
      ['10-05', james_, both],
      ['10-12', james_, both],
      ['10-19', james_, both],
      ['10-26', james_, []],
      ['11-02', james_, []],
    ]
    expect(await dates(ctx, id)).toEqual(expected)
    // Found by the name, and not among those an edit sends back.
    const found = await ok<MeetingListResponse>(ctx, '/meetings?view=all&q=whitfield')
    expect(JSON.stringify(found)).toContain('Weekly review')

    // Changed from a held date on, and taken back, they stay on the dates held.
    const next = await call(ctx, 'POST', `/meetings/${id}/successors`, {
      from: '2026-10-12T10:00',
      title: 'Review',
    })
    expect(next.statusCode, next.body).toBeLessThan(300)
    expect(await dates(ctx, id)).toEqual(expected)
    expect((await call(ctx, 'PATCH', `/meetings/${id}`, { attendeeIds: [] })).statusCode).toBe(200)
    expect((await dates(ctx, id))[0]).toEqual(['10-05', [], both])
  })

  it('is kept whole when a change from one date on is taken back after the delete', async () => {
    const { ctx, sarah } = await setup()
    const { meetingId: id } = await createMeeting(ctx, { ...weekly, attendeeIds: [sarah.id] })
    const next = await call(ctx, 'POST', `/meetings/${id}/successors`, {
      from: '2026-10-12T10:00',
      title: 'Review',
    })
    await gone(ctx, `/people/${sarah.id}`)
    const made = next.json() as MeetingOccurrence
    const back = await call(ctx, 'POST', `/meetings/${made.meetingId}/rejoin`)
    expect(back.statusCode, back.body).toBeLessThan(300)
    expect((await dates(ctx, id)).map(([day, , was]) => [day, was])).toEqual([
      ['10-05', ['Sarah Whitfield']],
      ['10-12', ['Sarah Whitfield']],
      ['10-19', ['Sarah Whitfield']],
      ['10-26', []],
      ['11-02', []],
    ])
  })
})

describe('a change on a timeline', () => {
  it('names what was deleted since, and says it is', async () => {
    // Sarah's role at Harbour & Lane is on her timeline.
    const { ctx, harbour, sarah, james } = await setup()
    const item = await createReading(ctx, { kind: 'book', title: 'The Overstory' })
    const by = { recommendedById: james.id }
    expect((await call(ctx, 'PATCH', `/reading/${item.id}`, by)).statusCode).toBe(200)

    const deleted = async (type: string, id: string) =>
      (await ok<Timeline>(ctx, `/timeline?type=${type}&id=${id}`)).deleted
    expect(await deleted('reading', item.id)).toEqual([])
    expect(await deleted('person', sarah.id)).toEqual([])
    await gone(ctx, `/people/${james.id}`)
    await gone(ctx, `/organisations/${harbour.id}`)
    expect(await deleted('reading', item.id)).toEqual([james.id])
    expect(await deleted('person', sarah.id)).toEqual([harbour.id])
  })
})

describe('something to read', () => {
  it('goes on saying who recommended it, and takes them back', async () => {
    const { ctx, sarah } = await setup()
    const item = await createReading(ctx, { kind: 'book', title: 'The Overstory' })
    const url = `/reading/${item.id}`
    const by = async (recommendedById: string | null) => {
      const res = await call(ctx, 'PATCH', url, { recommendedById })
      expect(res.statusCode, res.body).toBe(200)
      return (res.json() as ReadingItemResponse).recommendedBy
    }
    await by(sarah.id)
    await gone(ctx, `/people/${sarah.id}`)
    const was = { id: sarah.id, name: 'Sarah Whitfield', initials: 'SW', avatarId: null }
    expect((await ok<ReadingItemResponse>(ctx, url)).recommendedBy).toEqual({
      ...was,
      deleted: true,
    })
    expect(await by(null)).toBeNull()
    expect(await by(sarah.id)).toMatchObject({ name: 'Sarah Whitfield', deleted: true })
  })
})
