import type { NoteResponse, TaskResponse } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../../../src/app'
import { hubSource } from '../../../src/modules'
import { createProject, createTask } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * The database keeps the number of each editor's last save written, so the server knows it after a
 * restart too.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const DAY = '2026-10-19'
const ID = '6f1c1a52-58a4-4a53-9d2e-0b7c4f3a9e10'
const OTHER = '7a2d3b63-69b5-4b64-8e3f-1c8d5a4b0f21'
const EDITOR = 'editor-one-0001'

const send = (
  ctx: Harness,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'GET',
  url: string,
  payload?: object,
  n?: number,
  editor = EDITOR,
) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...ctx.authed, ...(n === undefined ? {} : { 'x-ctws-save': `${editor}:${n}` }) },
    ...(payload && { payload }),
  })

const bodyOf = async (ctx: Harness, id: string) =>
  (await send(ctx, 'GET', `/notes/${id}`)).json<NoteResponse>().body

/** The same database, and nothing remembered: as after a restart or an upgrade. */
async function restarted(ctx: Harness): Promise<Harness> {
  const app = await buildApp({ env: ctx.env, db: ctx.db, modules: ctx.modules, hub: hubSource })
  await app.ready()
  cleanups.unshift(() => app.close())
  return { ...ctx, app }
}

/** Until `n` requests wait for a row that another transaction holds. */
const waiting = (ctx: Harness, n: number) =>
  vi.waitFor(
    async () => {
      const { rows } = await ctx.db.execute(sql`
        select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`)
      expect(rows).toHaveLength(n)
    },
    { timeout: 10_000, interval: 10 },
  )

const marks = async (ctx: Harness) =>
  (await ctx.db.execute(sql`select wrote, save::int, title from save_marks order by editor`)).rows

describe('the number of the last save written', () => {
  it('refuses a late old save of a note, a day and a task after a restart', async () => {
    let ctx = await setupWith(cleanups)
    const task = await createTask(ctx, await createProject(ctx), 'T')
    await send(ctx, 'POST', '/notes', { id: ID, body: 'first' }, 1, 'on-the-note')
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'latest' }, 3, 'on-the-note')
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'latest' }, 3, 'on-the-day')
    await send(ctx, 'PATCH', `/tasks/${task}`, { notes: 'latest' }, 3, 'on-the-task')
    ctx = await restarted(ctx)
    const note = await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'old' }, 2, 'on-the-note')
    const day = await send(ctx, 'PUT', `/notes/days/${DAY}`, { body: 'old' }, 2, 'on-the-day')
    const notes = await send(ctx, 'PATCH', `/tasks/${task}`, { notes: 'old' }, 2, 'on-the-task')
    expect([note.statusCode, day.statusCode, notes.statusCode]).toEqual([200, 200, 200])
    expect(note.json<NoteResponse>().body).toBe('latest')
    expect(day.json<{ note: NoteResponse }>().note.body).toBe('latest')
    expect(notes.json<TaskResponse>().notes).toBe('latest')
    expect(await bodyOf(ctx, ID)).toBe('latest')
  })

  it('is one row for each editor, with what it wrote and the name a first write gave', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'POST', '/notes', { id: ID, title: 'Plan', body: 'a' }, 1)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'ab' }, 2)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'abc' }, 5)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'by a script' })
    expect(await marks(ctx)).toEqual([{ wrote: ID, save: 5, title: 'Plan' }])
  })

  it('goes with a note that is deleted', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'POST', '/notes', { id: ID, title: 'Plan', body: 'a' }, 1)
    expect((await send(ctx, 'DELETE', `/notes/${ID}`)).statusCode).toBe(200)
    expect(await marks(ctx)).toEqual([])
  })

  it('keeps the number for a day, which has another note after', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: ID, body: 'words' }, 2)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { body: '' }, 4)
    expect(await marks(ctx)).toEqual([{ wrote: ID, save: 4, title: null }])
    // Taken away since: an earlier one does not make it again.
    const late = await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'words' }, 3)
    expect(late.json()).toEqual({ note: null })
    // Deleted by its id too.
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'again' }, 5)
    expect((await send(ctx, 'DELETE', `/notes/${OTHER}`)).statusCode).toBe(200)
    const after = await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'old' }, 4)
    expect(after.json()).toEqual({ note: null })
  })

  it('keeps the number of a day with no note, emptied before it was made', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { body: '' }, 4)
    const late = await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: ID, body: 'words' }, 3)
    expect(late.json()).toEqual({ note: null })
  })

  it('counts only once its write is committed', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'POST', '/notes', { id: ID, body: 'a' }, 1)
    let release!: () => void
    const held = new Promise<void>((done) => (release = done))
    let took!: () => void
    const taken = new Promise<void>((done) => (took = done))
    const holding = ctx.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from notes where id = ${ID} for update`)
      took()
      await held
    })
    await Promise.race([taken, holding])
    // The note held elsewhere: the newer save waits with its number, and the older one behind it.
    const save = (n: number, body: string) =>
      Promise.resolve(send(ctx, 'PATCH', `/notes/${ID}`, { body }, n))
    const sent: ReturnType<typeof save>[] = []
    try {
      sent.push(save(3, 'newer'))
      await waiting(ctx, 1)
      sent.push(save(2, 'older'))
      await waiting(ctx, 2)
    } finally {
      // Or a failed wait would leave the note held, and the saves would hang the teardown.
      release()
      await holding
    }
    const answers = await Promise.all(sent)
    expect(answers.map((a) => a.json<NoteResponse>().body)).toEqual(['newer', 'newer'])
    expect(await bodyOf(ctx, ID)).toBe('newer')
  })

  it('is not taken for a number of another note made where the first was', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: ID, body: 'mine' }, 1)
    await send(ctx, 'DELETE', `/notes/${ID}`)
    await ctx.app.inject({
      method: 'PUT',
      url: `/api/v1/notes/days/${DAY}`,
      headers: ctx.authed,
      payload: { id: OTHER, body: 'B new' },
    })
    const from = [
      { save: null, ...textChange('', 'mine more') },
      { save: 1, ...textChange('mine', 'mine more') },
    ]
    const res = await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: ID, body: 'mine more', from }, 2)
    expect(res.json<{ note: NoteResponse }>().note.body).toBe('B new\n\nmine more')
  })

  it('refuses a late save of a note moved to another thing since', async () => {
    const ctx = await setupWith(cleanups)
    const project = await createProject(ctx)
    await send(ctx, 'POST', '/notes', { id: ID, body: 'first' }, 1)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'latest' }, 3)
    await send(ctx, 'PATCH', `/notes/${ID}`, { anchor: { type: 'project', id: project } })
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'old' }, 2)
    expect(await bodyOf(ctx, ID)).toBe('latest')
  })

  it('goes with a task, everything under it, and the tasks of a deleted project', async () => {
    const ctx = await setupWith(cleanups)
    const project = await createProject(ctx)
    const task = await createTask(ctx, project, 'T')
    const child = await createTask(ctx, project, 'C', task)
    const kept = await createTask(ctx, project, 'K')
    const gone = await createProject(ctx)
    const inGone = await createTask(ctx, gone, 'G')
    for (const id of [task, child, kept, inGone])
      await send(ctx, 'PATCH', `/tasks/${id}`, { notes: 'words' }, 1, `editor-of-${id}`)
    expect((await send(ctx, 'DELETE', `/tasks/${task}`)).statusCode).toBe(200)
    expect((await send(ctx, 'DELETE', `/projects/${gone}`)).statusCode).toBe(200)
    expect(await marks(ctx)).toEqual([{ wrote: kept, save: 1, title: null }])
  })

  // Sent with every text that had no answer, a save is far longer than its words.
  it('takes a save that tells of several long texts, of a task and of a new note', async () => {
    const ctx = await setupWith(cleanups)
    const task = await createTask(ctx, await createProject(ctx), 'T')
    const long = (c: string) => c.repeat(99_000)
    const from = ['甲', '乙', '丙'].map((c, n) => ({
      save: n + 1,
      ...textChange(long(c), long('丁')),
    }))
    const notes = await send(ctx, 'PATCH', `/tasks/${task}`, { notes: long('丁'), from }, 4)
    const made = await send(ctx, 'POST', '/notes', { id: ID, body: long('丁'), from }, 5)
    expect([notes.statusCode, made.statusCode]).toEqual([200, 201])
  })

  // As after the update to this version: what landed before it has no number.
  it('adds a first write under what is there where it has no number, and loses no word', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: ID, body: 'mine' }, 1)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { body: 'mine\nby another' })
    await ctx.db.execute(sql`delete from save_marks`)
    const from = [
      { save: null, ...textChange('', 'mine, more') },
      { save: 1, ...textChange('mine', 'mine, more') },
    ]
    const res = await send(
      ctx,
      'PUT',
      `/notes/days/${DAY}`,
      { id: ID, body: 'mine, more', from },
      2,
    )
    expect(res.json<{ note: NoteResponse }>().note.body).toBe('mine\nby another\n\nmine, more')
  })
})
