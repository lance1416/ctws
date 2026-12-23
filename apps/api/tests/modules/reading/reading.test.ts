import type { ReadingItemResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { setupWith, type Harness, web, secondUser } from '../../helpers/harness'
import { createProject, createReading } from '../../helpers/builders'

/**
 * The reading list. A link may have no title, because capturing one is pasting a url and nothing
 * else. Its rows are scoped by workspace on their own, not through a project, because an item need
 * not have one.
 */

const cleanups: (() => Promise<void>)[] = []

const setup = () => setupWith(cleanups)
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const add = (ctx: Harness, payload: Record<string, unknown>) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/reading', headers: web(ctx), payload })

const patch = (ctx: Harness, id: string, payload: Record<string, unknown>) =>
  ctx.app.inject({ method: 'PATCH', url: `/api/v1/reading/${id}`, headers: web(ctx), payload })

/** Adds an item and files it under a project, as the pane does. */
async function filed(
  ctx: Harness,
  payload: Parameters<typeof createReading>[1],
  projectId: string,
): Promise<ReadingItemResponse> {
  const item = await createReading(ctx, payload)
  const res = await patch(ctx, item.id, { projectId })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as ReadingItemResponse
}

async function list(ctx: Harness, query = ''): Promise<ReadingItemResponse[]> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/reading${query}`,
    headers: ctx.authed,
  })
  expect(res.statusCode).toBe(200)
  return (res.json() as { reading: ReadingItemResponse[] }).reading
}

describe('reading list', () => {
  it('takes a bare url, and leaves the title empty rather than inventing one', async () => {
    // A pasted link is shown by its host until somebody types a title. A server that filled the
    // title in with the url would leave nobody able to tell a real title from a placeholder.
    const ctx = await setup()
    const item = await createReading(ctx, { kind: 'link', url: 'https://linear.app/now/redesign' })
    expect(item).toMatchObject({ kind: 'link', title: null, author: null, status: 'todo' })
    expect(item.url).toBe('https://linear.app/now/redesign')
  })

  it('keeps a book and a link apart, both ways round', async () => {
    const ctx = await setup()
    expect(
      (await add(ctx, { kind: 'book', title: '设计心理学', url: 'https://x.test' })).statusCode,
    ).toBe(400)
    expect(
      (await add(ctx, { kind: 'link', url: 'https://x.test', author: '某人' })).statusCode,
    ).toBe(400)

    const book = await createReading(ctx, { kind: 'book', title: '设计心理学' })
    expect(book).toMatchObject({ kind: 'book', url: null, author: null })
  })

  it('refuses a url that is not http(s), because the list renders it as a link', async () => {
    const ctx = await setup()
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>']) {
      expect((await add(ctx, { kind: 'link', url })).statusCode, url).toBe(400)
    }
  })

  it('lists newest first, which is where the thing you just saved is', async () => {
    const ctx = await setup()
    await createReading(ctx, { kind: 'book', title: '第一本' })
    await createReading(ctx, { kind: 'book', title: '第二本' })
    expect((await list(ctx)).map((i) => i.title)).toEqual(['第二本', '第一本'])
  })

  it('files an item under a shell project, and says which', async () => {
    // A project is the shell's dimension: an article about CTWS belongs to CTWS exactly as a task
    // does, and the module hangs its rows on it without owning it.
    const ctx = await setup()
    const pid = await createProject(ctx, 'CTWS')
    const item = await filed(ctx, { kind: 'link', url: 'https://x.test/a' }, pid)
    expect(item).toMatchObject({ projectId: pid, projectName: 'CTWS' })
  })

  it('keeps an item when its project is deleted, rather than throwing a book away', async () => {
    // Projects are soft-deleted, so the edge stays; the module reports only the project you can
    // still see, on both fields at once.
    const ctx = await setup()
    const pid = await createProject(ctx, '临时')
    const item = await filed(ctx, { kind: 'book', title: '留下来的书' }, pid)
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/projects/${pid}`,
      headers: web(ctx),
    })
    expect(del.statusCode).toBe(204)

    const kept = (await list(ctx)).find((i) => i.id === item.id)
    expect(kept).toMatchObject({ title: '留下来的书', projectId: null, projectName: null })
  })

  it('lists only what belongs to no project, for the line under Reading in Things', async () => {
    // What is filed under a project is on that project's page; the line counts the rest.
    const ctx = await setup()
    const pid = await createProject(ctx, 'CTWS')
    await filed(ctx, { kind: 'link', url: 'https://x.test/filed' }, pid)
    await createReading(ctx, { kind: 'book', title: '散的书' })

    const loose = await list(ctx, '?unfiled=true')
    expect(loose.map((i) => i.title)).toEqual(['散的书'])
    // And it is a filter, not the whole list: without it both are there.
    expect(await list(ctx)).toHaveLength(2)
  })

  it('counts an item whose project was deleted as having none', async () => {
    // The row reports only the project you can still see, so an item left behind by a deleted
    // project has to turn up here, or it would be on no list at all.
    const ctx = await setup()
    const pid = await createProject(ctx, '没了的项目')
    await filed(ctx, { kind: 'book', title: '留下来的书' }, pid)
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/projects/${pid}`, headers: web(ctx) })

    expect((await list(ctx, '?unfiled=true')).map((i) => i.title)).toEqual(['留下来的书'])
  })

  it('refuses the fields of the other kind on a patch, as unprocessable and not a crash', async () => {
    const ctx = await setup()
    const book = await createReading(ctx, { kind: 'book', title: '一本书' })
    const link = await createReading(ctx, { kind: 'link', url: 'https://x.test/b' })
    expect((await patch(ctx, book.id, { url: 'https://x.test/c' })).statusCode).toBe(422)
    expect((await patch(ctx, link.id, { author: '某人' })).statusCode).toBe(422)
    // A book with no title is not a book; a link without one falls back to its host.
    expect((await patch(ctx, book.id, { title: null })).statusCode).toBe(422)
    expect((await patch(ctx, link.id, { title: null })).statusCode).toBe(200)
  })

  it('does not let a link become a book', async () => {
    const ctx = await setup()
    const link = await createReading(ctx, { kind: 'link', url: 'https://x.test/d' })
    expect((await patch(ctx, link.id, { kind: 'book' })).statusCode).toBe(400)
  })

  it('finds an item by its url, because half of them have no title yet', async () => {
    const ctx = await setup()
    await createReading(ctx, { kind: 'link', url: 'https://linear.app/now/redesign' })
    const book = await createReading(ctx, { kind: 'book', title: '设计心理学' })
    expect((await patch(ctx, book.id, { author: 'Don Norman' })).statusCode).toBe(200)

    const hits = async (q: string) => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/reading?q=${encodeURIComponent(q)}`,
        headers: ctx.authed,
      })
      expect(res.statusCode).toBe(200)
      return (res.json() as { reading: ReadingItemResponse[] }).reading
    }
    expect((await hits('linear')).map((i) => i.url)).toEqual(['https://linear.app/now/redesign'])
    expect((await hits('Norman')).map((i) => i.title)).toEqual(['设计心理学'])
    // A wildcard typed by a person is a character, not a pattern.
    expect(await hits('%')).toEqual([])
  })

  it('hides a deleted item from every read, and refuses to delete it twice', async () => {
    const ctx = await setup()
    const item = await createReading(ctx, { kind: 'book', title: '不要了' })
    const del = () =>
      ctx.app.inject({ method: 'DELETE', url: `/api/v1/reading/${item.id}`, headers: web(ctx) })
    expect((await del()).statusCode).toBe(204)
    expect((await del()).statusCode).toBe(404)
    expect(await list(ctx)).toEqual([])
  })

  it('keeps one workspace out of another, as a not-found', async () => {
    const ctx = await setup()
    const mine = await createReading(ctx, { kind: 'book', title: '我的书' })

    // The same app, so this is one database and the isolation under test is real.
    const theirs = await secondUser(ctx)

    expect(await list(theirs)).toEqual([])
    expect((await patch(theirs, mine.id, { status: 'done' })).statusCode).toBe(404)
    const del = await theirs.app.inject({
      method: 'DELETE',
      url: `/api/v1/reading/${mine.id}`,
      headers: web(theirs),
    })
    expect(del.statusCode).toBe(404)
    // And it is still there for its owner.
    expect((await list(ctx)).map((i) => i.title)).toEqual(['我的书'])
  })

  it('refuses a project from another workspace as a not-found', async () => {
    const ctx = await setup()
    const theirs = await secondUser(ctx, 'two@example.com')
    const theirProject = await createProject(theirs, '别人的项目')
    const book = await createReading(ctx, { kind: 'book', title: 'Book' })
    expect((await patch(ctx, book.id, { projectId: theirProject })).statusCode).toBe(404)
  })
})

describe('adding in a flood', () => {
  it('refuses an account past its adds for the minute, and leaves the others alone', async () => {
    const ctx = await setup()
    const other = await secondUser(ctx, 'flood-other@example.com')
    const answers: number[] = []
    for (let i = 0; i <= 30; i++) {
      answers.push((await add(ctx, { kind: 'book', title: `Book ${i}` })).statusCode)
    }
    expect(answers.slice(0, 30)).toEqual(Array(30).fill(201))
    expect(answers[30]).toBe(429)
    expect((await add(other, { kind: 'book', title: 'Mine' })).statusCode).toBe(201)
  })
})

describe('who recommended it', () => {
  it('is set, changed and cleared on the item, each a line naming them on its timeline', async () => {
    const ctx = await setup()
    const item = await createReading(ctx, { kind: 'book', title: 'Thinking in Systems' })
    const person = async (givenName: string) => {
      const r = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/people',
        headers: web(ctx),
        payload: { givenName },
      })
      return (r.json() as { id: string }).id
    }
    const mira = await person('Mira')
    const james = await person('James')
    const set = async (recommendedById: string | null) => {
      const res = await patch(ctx, item.id, { recommendedById })
      expect(res.statusCode, res.body).toBe(200)
      return (res.json() as ReadingItemResponse).recommendedBy
    }
    expect(await set(mira)).toEqual({ id: mira, name: 'Mira', initials: 'MI', avatarId: null })
    expect(await set(james)).toEqual({ id: james, name: 'James', initials: 'JA', avatarId: null })
    expect(await set(null)).toBeNull()

    const lines = await ctx.db.execute(sql`
      select payload from events
      where object_type = 'reading' and object_id = ${item.id} and type = 'field_changed'
      order by occurred_at, id
    `)
    expect(lines.rows.map((r) => r.payload)).toEqual([
      { field: 'recommendedBy', from: null, to: mira, fromName: null, toName: 'Mira' },
      { field: 'recommendedBy', from: mira, to: james, fromName: 'Mira', toName: 'James' },
      { field: 'recommendedBy', from: james, to: null, fromName: 'James', toName: null },
    ])
  })

  it('refuses someone who is not there', async () => {
    const ctx = await setup()
    const item = await createReading(ctx, { kind: 'book', title: 'Thinking in Systems' })
    const res = await patch(ctx, item.id, {
      recommendedById: '00000000-0000-4000-8000-000000000000',
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('reading finished on a day', () => {
  it('is what was marked done in that day of the account, once each', async () => {
    const clock = { now: new Date('2026-11-03T15:59:00Z') }
    const ctx = await setupWith(cleanups, 'me@example.com', {
      clock: () => clock.now,
      timezone: 'Asia/Shanghai',
    })
    const book = (title: string) => createReading(ctx, { kind: 'book', title })
    const finish = async (at: string, id: string) => {
      clock.now = new Date(at)
      expect((await patch(ctx, id, { status: 'done' })).statusCode).toBe(200)
    }
    const before = await book('The evening before')
    const dune = await book('Dune')
    const emma = await book('Emma')
    await finish('2026-11-03T15:59:00Z', before.id)
    await finish('2026-11-03T16:00:00Z', dune.id)
    await finish('2026-11-04T08:00:00Z', emma.id)
    clock.now = new Date('2026-11-05T08:00:00Z')

    expect((await list(ctx, '?view=finished&day=2026-11-04')).map((r) => r.title)).toEqual([
      'Emma',
      'Dune',
    ])
    const counts = await ctx.app.inject({
      url: '/api/v1/review/counts?from=2026-11-04&to=2026-11-04',
      headers: ctx.authed,
    })
    expect(counts.json().counts).toMatchObject({ readingFinished: 2 })
  })
})

describe('reading finished, then set back', () => {
  async function setup() {
    const clock = { now: new Date('2026-11-02T08:00:00Z') }
    const ctx = await setupWith(cleanups, 'me@example.com', { clock: () => clock.now })
    const item = await createReading(ctx, { kind: 'book', title: 'Dune' })
    const set = async (at: string, status: string) => {
      clock.now = new Date(at)
      expect((await patch(ctx, item.id, { status })).statusCode).toBe(200)
    }
    /** What a span of days has as finished: the count, and on one day the list too. */
    const finished = async (from: string, to = from) => {
      const res = await ctx.app.inject({
        url: `/api/v1/review/counts?from=${from}&to=${to}`,
        headers: ctx.authed,
      })
      const n = res.json<{ counts: { readingFinished: number } }>().counts.readingFinished
      if (from === to) expect(await list(ctx, `?view=finished&day=${from}`)).toHaveLength(n)
      return n
    }
    return { set, finished }
  }

  it('is not finished in a period it was set back in', async () => {
    const t = await setup()
    await t.set('2026-11-03T08:00:00Z', 'done')
    await t.set('2026-11-03T12:00:00Z', 'reading')
    expect(await t.finished('2026-11-03')).toBe(0)
    expect(await t.finished('2026-11-02', '2026-11-08')).toBe(0)
  })

  it('stays finished in an earlier period', async () => {
    const t = await setup()
    await t.set('2026-11-03T08:00:00Z', 'done')
    await t.set('2026-11-04T08:00:00Z', 'todo')
    expect(await t.finished('2026-11-03')).toBe(1)
    expect(await t.finished('2026-11-04')).toBe(0)
    expect(await t.finished('2026-11-02', '2026-11-08')).toBe(0)
  })

  it('is one when finished again', async () => {
    const t = await setup()
    await t.set('2026-11-03T08:00:00Z', 'done')
    await t.set('2026-11-03T09:00:00Z', 'reading')
    await t.set('2026-11-03T10:00:00Z', 'done')
    expect(await t.finished('2026-11-03')).toBe(1)
  })

  it('is not finished anew by a slip taken back at once', async () => {
    const t = await setup()
    await t.set('2026-11-03T08:00:00Z', 'done')
    await t.set('2026-11-10T08:00:00Z', 'reading')
    await t.set('2026-11-10T08:00:20Z', 'done')
    expect(await t.finished('2026-11-10')).toBe(0)
    expect(await t.finished('2026-11-03')).toBe(1)
  })
})
