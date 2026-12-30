import type { SearchEverythingResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson, createProject, createTask } from '../helpers/builders'
import { appWithUser, secondUser, web, type Harness } from '../helpers/harness'

/**
 * One search for everything (`GET /search`): every kind's first five and how many there are, in the
 * fixed order; or one kind, a page at a time. Each kind's module reads the text its own way: a
 * person by an alias too.
 */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup(): Promise<Harness> {
  const ctx = await appWithUser()
  cleanups.push(ctx.stop)
  return ctx
}

async function search(ctx: Harness, query: string): Promise<SearchEverythingResponse> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/search?${query}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as SearchEverythingResponse
}

describe('GET /search', () => {
  it('gives each kind its first five and its total, people first', async () => {
    const ctx = await setup()
    for (let i = 1; i <= 7; i++) await createPerson(ctx, { name: `Stripe contact ${i}` })
    const pid = await createProject(ctx, 'Stripe onsite')
    await createTask(ctx, pid, 'Stripe take-home')
    const body = await search(ctx, 'q=stripe')
    expect(body.groups.map((g) => [g.type, g.total, g.items.length])).toEqual([
      ['person', 7, 5],
      ['task', 1, 1],
      ['project', 1, 1],
    ])
    expect(body.page).toBeNull()
  })

  it('finds a thing by a link saved on it, and shows the link', async () => {
    const ctx = await setup()
    const pid = await createProject(ctx, 'Move house')
    const tid = await createTask(ctx, pid, 'Send the forms')
    const save = async (type: string, id: string, payload: object) => {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/resources',
        headers: ctx.authed,
        payload: { owner: { type, id }, ...payload },
      })
      expect(res.statusCode, res.body).toBe(201)
    }
    await save('project', pid, { url: 'https://example.com/careers', name: 'Applications sheet' })
    await save('task', tid, { url: 'https://example.com/careers/form' })

    const found = await search(ctx, 'q=careers&notes=true')
    expect(found.groups.map((g) => [g.type, g.total, g.items.map((x) => x.id)])).toEqual([
      ['task', 1, [tid]],
      ['project', 1, [pid]],
    ])
    expect(found.groups[1]!.items[0]!.excerpt).toContain('/careers')
    const one = await search(ctx, 'q=applications+sheet&kind=project&notes=true')
    expect(one.groups.map((g) => [g.type, g.total])).toEqual([['project', 1]])
    // A search by name alone, as the picker asks, does not look at links.
    expect((await search(ctx, 'q=careers')).groups).toEqual([])
  })

  it('pages through one kind, all of it', async () => {
    const ctx = await setup()
    for (let i = 1; i <= 7; i++) await createPerson(ctx, { name: `Stripe contact ${i}` })
    const first = await search(ctx, 'q=stripe&kind=person&limit=4')
    expect(first.groups[0]!.total).toBe(7)
    expect(first.groups[0]!.items).toHaveLength(4)
    const next = await search(ctx, `q=stripe&kind=person&limit=4&cursor=${first.page!.nextCursor}`)
    expect(next.groups[0]!.items).toHaveLength(3)
    expect(next.page!.nextCursor).toBeNull()
    const ids = [...first.groups[0]!.items, ...next.groups[0]!.items].map((p) => p.id)
    expect(new Set(ids).size).toBe(7)
  })

  it('finds a person by an alias', async () => {
    const ctx = await setup()
    await createPerson(ctx, { name: '李雯', aliases: [{ name: 'Wendy', label: null }] })
    const body = await search(ctx, 'q=wendy')
    expect(body.groups).toEqual([
      expect.objectContaining({
        type: 'person',
        total: 1,
        items: [expect.objectContaining({ title: '李雯' })],
      }),
    ])
  })

  it('keeps one workspace out of another', async () => {
    const ctx = await setup()
    await createPerson(ctx, { name: 'Stripe contact' })
    const theirs = await secondUser(ctx)
    expect((await search(theirs, 'q=stripe')).groups).toEqual([])
  })

  it('names an untitled note on a meeting by the meeting and that day', async () => {
    const ctx = await setup()
    const post = async (url: string, payload: object) => {
      const res = await ctx.app.inject({ method: 'POST', url, headers: web(ctx), payload })
      expect(res.statusCode, res.body).toBeLessThan(300)
      return res.json() as Record<string, string>
    }
    const m = await post('/api/v1/meetings', {
      title: 'Atlas weekly',
      startsLocal: '2026-10-19T09:00',
      timeZone: 'Europe/London',
      durationMinutes: 45,
    })
    await post('/api/v1/notes', {
      title: null,
      body: '## Updates\n\nThe importer ships Friday.',
      anchor: { type: 'meeting', id: m.meetingId, occurrenceId: '2026-10-19T09:00' },
    })
    await post('/api/v1/notes', { title: 'Importer plan', body: 'The importer, step by step.' })
    const body = await search(ctx, 'q=importer&kind=note')
    expect(body.groups[0]!.items.map((i) => i.title).sort()).toEqual([
      'Atlas weekly, Oct 19',
      'Importer plan',
    ])
    // Called by the meeting's name, it is found by it too, and counted; the meeting as well.
    const byName = await search(ctx, 'q=atlas%20weekly')
    const notes = byName.groups.find((g) => g.type === 'note')!
    expect(notes.items.map((i) => i.title)).toEqual(['Atlas weekly, Oct 19'])
    expect(notes.total).toBe(1)
    expect(byName.groups.find((g) => g.type === 'meeting')!.items.map((i) => i.title)).toEqual([
      'Atlas weekly',
    ])
  })
})

describe('how matches rank', () => {
  const people = (body: SearchEverythingResponse) =>
    body.groups.find((g) => g.type === 'person')?.items.map((i) => i.title) ?? []

  it('puts a name it starts first, then one a word of starts, then one with it inside', async () => {
    const ctx = await setup()
    for (const name of ['Femi Ford', 'Femi Gill', 'Ami Mirza', 'Mira Chen'])
      await createPerson(ctx, { name })
    // An alias that starts so counts as the name starting so: 李雯 goes by Wendy.
    await createPerson(ctx, { name: '李雯', aliases: [{ name: 'Mimi Li' }] })
    expect(people(await search(ctx, 'q=mi'))).toEqual([
      'Mira Chen',
      '李雯',
      'Ami Mirza',
      'Femi Ford',
      'Femi Gill',
    ])
  })

  it('puts what was opened lately first among equally good matches', async () => {
    const ctx = await setup()
    await createPerson(ctx, { name: 'Mira Chen' })
    const later = await createPerson(ctx, { name: 'Miles Park' })
    const femi = await createPerson(ctx, { name: 'Femi Ford' })
    // Opened lately, newest first: Femi then Miles. Femi stays behind both who start "Mi".
    const recent = [femi.id, later.id].join(',')
    expect(people(await search(ctx, `q=mi&recent=${recent}`))).toEqual([
      'Miles Park',
      'Mira Chen',
      'Femi Ford',
    ])
  })
})

describe('a search of what is written (`notes=true`)', () => {
  const made = async (ctx: Harness, url: string, payload: object) => {
    const res = await ctx.app.inject({ method: 'POST', url, headers: web(ctx), payload })
    expect(res.statusCode, res.body).toBeLessThan(300)
    return res.json() as { id: string; meetingId: string }
  }
  const message = (
    ctx: Harness,
    said: { subject: string; body: string | null; occurredAt?: string },
  ) =>
    made(ctx, '/api/v1/communication', {
      direction: 'received',
      channel: 'email',
      occurredAt: '2026-10-20T09:00:00Z',
      parties: [{ type: 'address', address: 'lee@example.org', role: 'from' }],
      ...said,
    })
  const items = (body: SearchEverythingResponse, type: string) =>
    body.groups.find((g) => g.type === type)?.items ?? []
  const found = async (ctx: Harness, q: string, more = '') =>
    (await search(ctx, `q=${encodeURIComponent(q)}&notes=true${more}`)).groups.flatMap((g) =>
      g.items.map((i) => [g.type, i.title, i.excerpt]),
    )

  /** One of each thing that has words written on it, each with a word of its own. */
  async function written(ctx: Harness) {
    const pid = await createProject(ctx, 'Hunt')
    const task = await createTask(ctx, pid, 'Call back', undefined, { notes: 'Ask about kumquat.' })
    const person = await createPerson(ctx, { name: 'Mira', note: 'Likes rhubarb.' })
    const org = await made(ctx, '/api/v1/organisations', { name: 'Stripe', note: 'Uses satsuma.' })
    const meeting = await createMeeting(ctx, {
      title: 'Screen',
      note: 'Bring a tamarind.',
      location: 'Juniper House',
    })
    const note = await made(ctx, '/api/v1/notes', { title: 'Prep', body: 'On the mulberry.' })
    const project = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/projects/${pid}`,
      headers: web(ctx),
      payload: { purpose: 'A job near the quince trees.' },
    })
    expect(project.statusCode, project.body).toBe(200)
    return { pid, task, person, org, meeting, note }
  }

  const EACH = [
    ['kumquat', 'task', 'Call back', 'Ask about kumquat.'],
    ['rhubarb', 'person', 'Mira', 'Likes rhubarb.'],
    ['satsuma', 'organisation', 'Stripe', 'Uses satsuma.'],
    ['tamarind', 'meeting', 'Screen', 'Bring a tamarind.'],
    ['juniper', 'meeting', 'Screen', 'Juniper House'],
    ['quince', 'project', 'Hunt', 'A job near the quince trees.'],
    ['mulberry', 'note', 'Prep', 'On the mulberry.'],
  ] as const

  it('finds each field, says why, and counts it', async () => {
    const ctx = await setup()
    await written(ctx)
    for (const [q, type, title, excerpt] of EACH) {
      const body = await search(ctx, `q=${q}&notes=true`)
      expect(
        body.groups.map((g) => [g.type, g.total, g.items.map((i) => [i.title, i.excerpt])]),
      ).toEqual([[type, 1, [[title, excerpt]]]])
      const one = await search(ctx, `q=${q}&notes=true&kind=${type}`)
      expect(one.groups[0]!.total).toBe(1)
    }
  })

  it('finds a phrase through bold, a link and a mention on each thing, and shows its words', async () => {
    const ctx = await setup()
    const pid = await createProject(ctx, 'Hunt')
    const mira = await createPerson(ctx, { name: 'Mira Chen' })
    const text = `Ask **Olga** about [the plan](https://example.com/zebra) with [@Mira Chen](ctws://person/${mira.id})`
    await createTask(ctx, pid, 'Task', undefined, { notes: text })
    await createPerson(ctx, { name: 'Person', note: text })
    await made(ctx, '/api/v1/organisations', { name: 'Organisation', note: text })
    await createMeeting(ctx, { title: 'Meeting', note: text })
    await made(ctx, '/api/v1/notes', { title: 'Note', body: text })
    await message(ctx, { subject: 'Message', body: text })
    const all = [
      ['communication', 'Message'],
      ['meeting', 'Meeting'],
      ['note', 'Note'],
      ['organisation', 'Organisation'],
      ['person', 'Person'],
      ['task', 'Task'],
    ]
    for (const [q, excerpt] of [
      ['ask olga about', 'Ask Olga about the plan with @Mira Chen'],
      ['about the plan', 'Ask Olga about the plan with @Mira Chen'],
      ['with @mira chen', '…the plan with @Mira Chen'],
      ['the plan with mira chen', '…Olga about the plan with @Mira Chen'],
      ['olga', 'Ask Olga about the plan with @Mira Chen'],
    ] as const) {
      const { groups } = await search(ctx, `q=${encodeURIComponent(q)}&notes=true`)
      expect(groups.map((g) => [g.type, ...g.items.map((i) => i.title)]).sort(), q).toEqual(all)
      for (const g of groups) {
        expect(g.total, `${q}: ${g.type}`).toBe(1)
        expect(g.items[0]!.excerpt, `${q}: ${g.type}`).toBe(excerpt)
      }
    }
    expect((await search(ctx, 'q=ask%20the%20plan&notes=true')).groups).toEqual([])
  })

  it('puts messages called by the words before those that only say them', async () => {
    const ctx = await setup()
    await message(ctx, { subject: 'Kumquat', body: null, occurredAt: '2026-10-01T09:00:00Z' })
    await message(ctx, { subject: 'Lunch', body: 'A **kumquat** each' })
    const { groups } = await search(ctx, 'q=kumquat&notes=true')
    expect(groups.map((g) => [g.type, g.total, g.items.map((i) => [i.title, i.excerpt])])).toEqual([
      [
        'communication',
        2,
        [
          ['Kumquat', undefined],
          ['Lunch', 'A kumquat each'],
        ],
      ],
    ])
  })

  it('gives a picker the messages found by their words, and those found as they are stored', async () => {
    const ctx = await setup()
    await message(ctx, {
      subject: 'Offer',
      body: 'Ask **Olga** about [the plan](https://example.com/zebra)',
    })
    for (const q of ['ask olga about the plan', 'olga', 'zebra', 'example.com/zebra', '**Olga**']) {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/links?view=candidates&kinds=communication&q=${encodeURIComponent(q)}`,
        headers: ctx.authed,
      })
      expect(res.statusCode, res.body).toBe(200)
      expect(
        res.json<{ candidates: { title: string }[] }>().candidates.map((c) => c.title),
        q,
      ).toEqual(['Offer'])
    }
  })

  it('leaves @ and the pickers by name', async () => {
    const ctx = await setup()
    await written(ctx)
    // Notes were already found by their words, everywhere.
    for (const [q] of EACH.slice(0, -1)) {
      expect((await search(ctx, `q=${q}`)).groups).toEqual([])
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/links?view=candidates&q=${q}`,
        headers: ctx.authed,
      })
      expect(res.statusCode, res.body).toBe(200)
      expect(res.body).not.toContain('"title"')
    }
    expect(items(await search(ctx, 'q=mulberry'), 'note')).toEqual([
      expect.objectContaining({ title: 'Prep' }),
    ])
  })

  it('keeps one account from what another wrote', async () => {
    const ctx = await setup()
    await written(ctx)
    const theirs = await secondUser(ctx)
    for (const [q] of EACH) expect(await found(theirs, q)).toEqual([])
  })

  it('does not show what is deleted', async () => {
    const ctx = await setup()
    const { pid, task, person, org, meeting, note } = await written(ctx)
    for (const url of [
      `/api/v1/tasks/${task}`,
      `/api/v1/projects/${pid}`,
      `/api/v1/people/${person.id}`,
      `/api/v1/organisations/${org.id}`,
      `/api/v1/meetings/${meeting.meetingId}`,
      `/api/v1/notes/${note.id}`,
    ]) {
      const res = await ctx.app.inject({ method: 'DELETE', url, headers: web(ctx) })
      expect(res.statusCode, res.body).toBeLessThan(300)
    }
    for (const [q] of EACH) expect(await found(ctx, q)).toEqual([])
  })

  it('puts every name before any note, page after page', async () => {
    const ctx = await setup()
    const pid = await createProject(ctx, 'Hunt')
    // The older ones are by name; the newer, which would be first, by what is written.
    await createTask(ctx, pid, 'Read about plum')
    await createTask(ctx, pid, 'Unplumbed')
    await createTask(ctx, pid, 'Later', undefined, { notes: 'plum is here' })
    await createPerson(ctx, { name: 'Zed Plum' })
    await createPerson(ctx, { name: 'Ann', note: 'plum' })
    await createPerson(ctx, { name: 'Bea', aliases: [{ name: 'Plummy', label: null }] })
    await made(ctx, '/api/v1/notes', { title: 'Plum jam', body: 'Sugar.' })
    await made(ctx, '/api/v1/notes', { title: null, body: '## Plum tart\n\nButter.' })
    await made(ctx, '/api/v1/notes', { title: 'Shopping', body: 'plum' })
    expect(
      (await found(ctx, 'plum')).map(([type, title, excerpt]) => [type, title, excerpt]),
    ).toEqual([
      ['person', 'Bea', undefined],
      ['person', 'Zed Plum', undefined],
      ['person', 'Ann', 'plum'],
      ['task', 'Read about plum', undefined],
      ['task', 'Unplumbed', undefined],
      ['task', 'Later', 'plum is here'],
      ['note', 'Plum jam', undefined],
      ['note', 'Plum tart', undefined],
      ['note', 'Shopping', 'plum'],
    ])
    const paged: string[] = []
    let cursor = ''
    do {
      const body = await search(ctx, `q=plum&notes=true&kind=task&limit=1${cursor}`)
      paged.push(body.groups[0]!.items[0]!.title)
      cursor = body.page?.nextCursor ? `&cursor=${body.page.nextCursor}` : ''
    } while (cursor)
    expect(paged).toEqual(['Read about plum', 'Unplumbed', 'Later'])
  })

  it('reads Markdown as its words, and takes % and _ as they are', async () => {
    const ctx = await setup()
    const pid = await createProject(ctx, 'Hunt')
    const uid = '0190aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
    await createTask(ctx, pid, 'Links', undefined, {
      notes: `## Next\n\n- [ ] **Ask** [@Mira Chen](ctws://person/${uid}) which [form](https://example.com/zebra) to send`,
    })
    await createTask(ctx, pid, 'Marks', undefined, { notes: 'Rose 100% on snake_case, a\\b too!' })
    await createTask(ctx, pid, 'Plain', undefined, { notes: 'Rose 1000 on snakeXcase' })
    await createTask(ctx, pid, '中文', undefined, {
      notes:
        '这是很长的一段说明文字，前面还有很多别的内容，面试官问了分布式系统的问题，后面继续写。',
    })

    expect(await found(ctx, 'mira chen which')).toEqual([
      ['task', 'Links', 'Next Ask @Mira Chen which form to send'],
    ])
    expect((await found(ctx, 'form to send'))[0]![2]).toContain('form to send')
    // An address is not words: nothing in it is found.
    for (const q of ['zebra', 'ctws://', '0190aaaa', 'example.com'])
      expect(await found(ctx, q)).toEqual([])

    expect((await found(ctx, '100%')).map(([, title]) => title)).toEqual(['Marks'])
    expect((await found(ctx, 'snake_case')).map(([, title]) => title)).toEqual(['Marks'])
    expect((await found(ctx, 'a\\b')).map(([, title]) => title)).toEqual(['Marks'])
    expect((await found(ctx, '!')).map(([, title]) => title)).toEqual(['Marks'])
    // Words typed with their brackets, as a link or plain text has them.
    await createTask(ctx, pid, 'Bracketed', undefined, { notes: 'Send the [draft] today.' })
    expect((await found(ctx, '[draft] today')).map(([, title]) => title)).toEqual(['Bracketed'])

    expect(await found(ctx, '分布式系统')).toEqual([
      ['task', '中文', expect.stringMatching(/^….{0,8}分布式系统的问题，后面继续写。$/)],
    ])
  })
})
