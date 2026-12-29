import type {
  lastContactsResponse,
  MeetingListResponse,
  notesResponse,
  PeopleRowsResponse,
  readingItemsResponse,
  ThreadsResponse,
} from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createReading,
} from '../helpers/builders'
import { type Harness, setupWith } from '../helpers/harness'

type LastContactsResponse = z.infer<typeof lastContactsResponse>
type NotesResponse = z.infer<typeof notesResponse>
type ReadingItemsResponse = z.infer<typeof readingItemsResponse>

const NOW = new Date('2026-03-18T12:00:00Z')

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const setup = () => setupWith(cleanups, undefined, { clock: () => NOW })

async function send<T>(
  ctx: Harness,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  payload?: object,
): Promise<T> {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300)
  return res.json() as T
}

const get = <T>(ctx: Harness, url: string) => send<T>(ctx, 'GET', url)

describe('every meeting', () => {
  const list = (ctx: Harness, query = '') =>
    get<MeetingListResponse>(ctx, `/meetings?view=all${query}`)

  async function seeded() {
    const ctx = await setup()
    const ada = await createPerson(ctx, { name: 'Ada' })
    const projectId = await createProject(ctx, 'House')
    // Mondays from Jan 5: ten held by Mar 18, the next on Mar 23.
    const weekly = await createMeeting(ctx, {
      title: 'Weekly',
      startsLocal: '2026-01-05T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      attendeeIds: [ada.id],
    })
    const old = await createMeeting(ctx, {
      title: 'Kickoff',
      startsLocal: '2025-06-02T10:00',
      location: 'Room 4',
      attendeeIds: [ada.id],
      projectId,
    })
    const recent = await createMeeting(ctx, { title: 'Review', startsLocal: '2026-03-03T10:00' })
    const soon = await createMeeting(ctx, { title: 'Call', startsLocal: '2026-03-19T10:00' })
    const far = await createMeeting(ctx, { title: 'Summit', startsLocal: '2027-09-01T10:00' })
    return { ctx, ada, projectId, weekly, old, recent, soon, far }
  }

  it('lists a series once: coming nearest first, then past newest first', async () => {
    const { ctx } = await seeded()
    const body = await list(ctx)
    expect(body.meetings.map((m) => [m.title, m.part, m.recurrenceId])).toEqual([
      ['Call', 'coming', '2026-03-19T10:00'],
      ['Weekly', 'coming', '2026-03-23T09:00'],
      ['Summit', 'coming', '2027-09-01T10:00'],
      ['Review', 'past', '2026-03-03T10:00'],
      ['Kickoff', 'past', '2025-06-02T10:00'],
    ])
    expect([body.total, body.all, body.coming, body.past]).toEqual([5, 5, 3, 2])
    expect(body.meetings[1]!.lastHeld?.recurrenceId).toBe('2026-03-16T09:00')
    // Call, Weekly, Summit, Review, Kickoff: how many held before the row's date, and unwritten.
    expect(body.meetings.map((m) => [m.earlier, m.unwritten])).toEqual([
      [0, 0],
      [11, 11],
      [0, 0],
      [0, 1],
      [0, 1],
    ])
    expect(body.months).toEqual([
      { part: 'coming', month: '2026-03', count: 2 },
      { part: 'coming', month: '2027-09', count: 1 },
      { part: 'past', month: '2026-03', count: 1 },
      { part: 'past', month: '2025-06', count: 1 },
    ])
    // Weekly, Review and Kickoff have a date held with no note.
    expect(body.counts.noNotes).toBe(3)
  })

  it('has a series with no end that starts years ahead', async () => {
    const ctx = await setup()
    await createMeeting(ctx, {
      title: 'Reunion',
      startsLocal: '2033-06-06T10:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
    })
    const body = await list(ctx)
    expect(body.meetings.map((m) => [m.title, m.part, m.recurrenceId])).toEqual([
      ['Reunion', 'coming', '2033-06-06T10:00'],
    ])
  })

  it('pages, and keeps the numbers of the whole on every page', async () => {
    const { ctx } = await seeded()
    const first = await list(ctx, '&limit=2')
    const second = await list(ctx, `&limit=2&cursor=${first.page.nextCursor}`)
    const third = await list(ctx, `&limit=2&cursor=${second.page.nextCursor}`)
    expect([...first.meetings, ...second.meetings, ...third.meetings].map((m) => m.title)).toEqual([
      'Call',
      'Weekly',
      'Summit',
      'Review',
      'Kickoff',
    ])
    expect(third.page.nextCursor).toBeNull()
    expect([third.total, third.coming, third.months.length]).toEqual([5, 3, 4])
  })

  it('narrows by search, project and person, over all of them', async () => {
    const { ctx, ada, projectId } = await seeded()
    const titles = async (query: string) => (await list(ctx, query)).meetings.map((m) => m.title)
    expect(await titles('&q=room')).toEqual(['Kickoff'])
    expect(await titles('&q=ada')).toEqual(['Weekly', 'Kickoff'])
    expect(await titles(`&projectId=${projectId}`)).toEqual(['Kickoff'])
    const withAda = await list(ctx, `&with=${ada.id}&limit=1`)
    expect([withAda.total, withAda.all]).toEqual([2, 5])
  })

  it('with no notes yet, lists each meeting once, at its newest date without one', async () => {
    const { ctx, weekly, old } = await seeded()
    for (const m of [old, { meetingId: weekly.meetingId, recurrenceId: '2026-03-16T09:00' }]) {
      await send(ctx, 'POST', '/notes', {
        body: 'Written',
        anchor: { type: 'meeting', id: m.meetingId, occurrenceId: m.recurrenceId },
      })
    }
    const body = await list(ctx, '&notes=none')
    expect(body.counts.noNotes).toBe(2)
    expect([body.total, body.all, body.coming, body.past]).toEqual([2, 5, 0, 2])
    expect(body.meetings.map((m) => [m.title, m.recurrenceId, m.earlier, m.unwritten])).toEqual([
      ['Weekly', '2026-03-09T09:00', 9, 10],
      ['Review', '2026-03-03T10:00', 0, 1],
    ])
    expect(body.months).toEqual([{ part: 'past', month: '2026-03', count: 2 }])
  })
})

describe('the People list', () => {
  const list = (ctx: Harness, query = '') =>
    get<PeopleRowsResponse>(ctx, `/people?view=list${query}`)

  async function seeded() {
    const ctx = await setup()
    const acme = await createOrganisation(ctx, { name: 'Acme' })
    const ana = await createPerson(ctx, {
      name: 'Ana',
      birthday: { calendar: 'solar', month: 3, day: 25 },
    })
    const bea = await createPerson(ctx, { name: 'Bea' })
    const cal = await createPerson(ctx, { name: 'Cal' })
    await send(ctx, 'PUT', `/people/${bea.id}/roles`, {
      roles: [{ organisationId: acme.id, title: 'Buyer' }],
    })
    const said = (personId: string, occurredAt: string) =>
      send(ctx, 'POST', '/communication', {
        direction: 'received',
        channel: 'email',
        parties: [{ type: 'person', id: personId, role: 'from' }],
        occurredAt,
      })
    // Ana 45 days ago: neither lately nor a while. Bea lately; Cal a while.
    await said(ana.id, '2026-02-01T12:00:00Z')
    await said(bea.id, '2026-03-10T12:00:00Z')
    await said(cal.id, '2025-11-01T12:00:00Z')
    await createPerson(ctx, { name: 'Dee' })
    return { ctx, acme, ana, bea, cal }
  }

  it('shows everyone with the last exchange at any age', async () => {
    const { ctx, acme } = await seeded()
    const body = await list(ctx)
    expect(body.people.map((p) => [p.name, p.lastTouch?.at.slice(0, 10) ?? null])).toEqual([
      ['Ana', '2026-02-01'],
      ['Bea', '2026-03-10'],
      ['Cal', '2025-11-01'],
      ['Dee', null],
    ])
    expect(body.people[1]).toMatchObject({
      organisationId: acme.id,
      organisationName: 'Acme',
      title: 'Buyer',
    })
    expect(body.people[0]!.birthday).toEqual({ day: '2026-03-25', inDays: 7 })
    expect([body.total, body.all]).toEqual([4, 4])
    expect(body.counts).toMatchObject({ recent: 1, quiet: 1, birthday: 1 })
  })

  it('filters, searches and sorts over everyone, a page at a time', async () => {
    const { ctx } = await seeded()
    const names = async (query: string) => (await list(ctx, query)).people.map((p) => p.name)
    expect(await names('&touch=recent')).toEqual(['Bea'])
    expect(await names('&touch=quiet')).toEqual(['Cal'])
    expect(await names('&birthday=soon')).toEqual(['Ana'])
    expect(await names('&q=acme')).toEqual(['Bea'])
    expect(await names('&sort=touch')).toEqual(['Bea', 'Ana', 'Cal', 'Dee'])
    expect((await names('&sort=birthday'))[0]).toBe('Ana')
    const first = await list(ctx, '&sort=touch&limit=3')
    expect(await names(`&sort=touch&limit=3&cursor=${first.page.nextCursor}`)).toEqual(['Dee'])
    const none = await list(ctx, '&q=zzz')
    expect([none.total, none.all, none.counts.recent]).toEqual([0, 4, 1])
  })

  it('gives each organisation what is next with it', async () => {
    const { ctx, acme, bea } = await seeded()
    await send(ctx, 'POST', '/communication', {
      direction: 'sent',
      channel: 'email',
      parties: [{ type: 'person', id: bea.id, role: 'to' }],
      occurredAt: '2026-01-05T12:00:00Z',
      awaitingReply: true,
      followUpOn: '2026-01-20',
    })
    const body = await get<LastContactsResponse>(ctx, '/communication?view=last-contacts')
    expect(body.contacts).toEqual([
      expect.objectContaining({
        organisationId: acme.id,
        next: { kind: 'follow-up', on: '2026-01-20', late: true },
      }),
    ])
  })
})

describe('the thread list', () => {
  const list = (ctx: Harness, query = '') =>
    get<ThreadsResponse>(ctx, `/communication/threads?${query}`)

  async function seeded() {
    const ctx = await setup()
    const zoe = await createPerson(ctx, { name: 'Zoe' })
    const log = (subject: string, occurredAt: string, more: object = {}) =>
      send(ctx, 'POST', '/communication', {
        direction: 'sent',
        channel: 'email',
        subject,
        parties: [{ type: 'address', address: 'x@example.com', role: 'to' }],
        occurredAt,
        ...more,
      })
    await log('Roof', '2026-01-10T12:00:00Z', { awaitingReply: true, followUpOn: '2026-04-01' })
    await log('Lease', '2026-02-10T12:00:00Z', { awaitingReply: true, followUpOn: '2026-03-01' })
    await log('Paint', '2026-03-10T12:00:00Z', {
      parties: [{ type: 'person', id: zoe.id, role: 'to' }],
    })
    return ctx
  }

  const subjects = (body: ThreadsResponse) => body.threads.map((t) => t.title)

  it('gives the numbers of all, of those that wait, and of each month', async () => {
    const ctx = await seeded()
    const body = await list(ctx, 'limit=1&months=true')
    expect([body.total, body.all, body.counts.awaiting]).toEqual([3, 3, 2])
    expect((await list(ctx, 'limit=1')).months).toEqual([])
    expect(body.months).toEqual([
      { month: '2026-03', count: 1 },
      { month: '2026-02', count: 1 },
      { month: '2026-01', count: 1 },
    ])
    const next = await list(ctx, `limit=1&cursor=${body.page.nextCursor}`)
    expect(subjects(next)).toEqual(['Lease'])
  })

  it('searches names, subjects and people over every thread', async () => {
    const ctx = await seeded()
    expect(subjects(await list(ctx, 'q=roo'))).toEqual(['Roof'])
    expect(subjects(await list(ctx, 'q=zoe'))).toEqual(['Paint'])
    const found = await list(ctx, 'q=x%40example&limit=1')
    expect([found.total, found.all]).toEqual([2, 3])
  })

  it('sorts oldest and by follow-up day', async () => {
    const ctx = await seeded()
    expect(subjects(await list(ctx, 'sort=oldest'))).toEqual(['Roof', 'Lease', 'Paint'])
    expect(subjects(await list(ctx, 'sort=followup'))).toEqual(['Lease', 'Roof', 'Paint'])
    expect(subjects(await list(ctx, 'awaiting=true&limit=1'))).toEqual(['Lease', 'Roof'])
    const paged = await list(ctx, 'awaiting=true&sort=followup&limit=1')
    expect([subjects(paged), paged.total, paged.page.nextCursor]).toEqual([['Lease'], 2, '1'])
    expect(subjects(await list(ctx, 'awaiting=true&sort=newest'))).toEqual(['Lease', 'Roof'])
  })
})

describe('the note list', () => {
  const list = (ctx: Harness, query = '') => get<NotesResponse>(ctx, `/notes?${query}`)

  it('filters by folder with those inside, pin and anchor, and sorts by title', async () => {
    const ctx = await setup()
    const outer = await send<{ id: string }>(ctx, 'POST', '/notes/folders', {
      name: 'Home',
      parentId: null,
    })
    const inner = await send<{ id: string }>(ctx, 'POST', '/notes/folders', {
      name: 'Garden',
      parentId: outer.id,
    })
    const person = await createPerson(ctx)
    await send(ctx, 'POST', '/notes', { title: 'Boiler', body: 'x', folderId: outer.id })
    await send(ctx, 'POST', '/notes', { body: '# Apples\nPrune in March', folderId: inner.id })
    const pinned = await send<{ id: string }>(ctx, 'POST', '/notes', { title: 'Car', body: 'x' })
    await send(ctx, 'PATCH', `/notes/${pinned.id}`, { pinned: true })
    await send(ctx, 'POST', '/notes', {
      body: 'About her',
      anchor: { type: 'person', id: person.id },
    })

    const all = await list(ctx, 'limit=1')
    expect([all.total, all.all, all.months]).toEqual([4, 4, [{ month: '2026-03', count: 4 }]])
    expect(all.counts).toEqual({
      pinned: 1,
      onThing: 1,
      folders: [
        { id: inner.id, count: 1 },
        { id: outer.id, count: 2 },
      ],
    })
    expect((await list(ctx, `folderId=${outer.id}`)).total).toBe(2)
    expect((await list(ctx, 'pinned=true')).notes.map((n) => n.title)).toEqual(['Car'])
    expect((await list(ctx, 'onThing=true')).total).toBe(1)
    expect((await list(ctx, 'q=prune')).total).toBe(1)
    const titled = await list(ctx, 'sort=title&limit=3')
    expect(titled.notes.map((n) => n.title ?? n.body.split('\n')[0])).toEqual([
      'About her',
      '# Apples',
      'Boiler',
    ])
    const rest = await list(ctx, `sort=title&limit=3&cursor=${titled.page.nextCursor}`)
    expect(rest.notes.map((n) => n.title)).toEqual(['Car'])
  })
})

describe('the reading list', () => {
  const list = (ctx: Harness, query = '') => get<ReadingItemsResponse>(ctx, `/reading?${query}`)

  it('gives group and filter numbers over all, and pages in group order', async () => {
    const ctx = await setup()
    const book = async (title: string, status?: string) => {
      const item = await createReading(ctx, { kind: 'book', title })
      if (status) await send(ctx, 'PATCH', `/reading/${item.id}`, { status })
    }
    await book('Emma', 'done')
    await book('Dune')
    await book('Babel', 'reading')
    await book('Circe', 'dropped')
    await createReading(ctx, { kind: 'link', url: 'https://example.com/a' })

    const all = await list(ctx, 'limit=1')
    expect([all.total, all.all]).toEqual([5, 5])
    expect(all.groups).toEqual({ todo: 2, reading: 1, done: 1, dropped: 1 })
    expect(all.counts).toEqual({ todo: 2, reading: 1, done: 1, dropped: 1, link: 1, book: 4 })

    const books = await list(ctx, 'kind=book&sort=title&limit=2')
    expect(books.reading.map((r) => r.title)).toEqual(['Babel', 'Dune'])
    expect([books.total, books.all, books.counts.link]).toEqual([4, 5, 1])
    const rest = await list(ctx, `kind=book&sort=title&limit=2&cursor=${books.page.nextCursor}`)
    expect(rest.reading.map((r) => r.title)).toEqual(['Emma', 'Circe'])
    expect((await list(ctx, 'status=done')).reading.map((r) => r.title)).toEqual(['Emma'])
    expect((await list(ctx, 'view=list&q=dun')).total).toBe(1)
  })
})
