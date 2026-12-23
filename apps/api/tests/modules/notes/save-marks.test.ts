import type { NoteResponse, TaskResponse } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../../src/app'
import { createProject, createTask } from '../../helpers/builders'
import { expectBlockedWhile, setupWith, type Harness } from '../../helpers/harness'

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
) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...ctx.authed, ...(n === undefined ? {} : { 'x-ctws-save': `${EDITOR}:${n}` }) },
    ...(payload && { payload }),
  })

const bodyOf = async (ctx: Harness, id: string) =>
  (await send(ctx, 'GET', `/notes/${id}`)).json<NoteResponse>().body

/** The same database, and nothing remembered: as after a restart or an upgrade. */
async function restarted(ctx: Harness): Promise<Harness> {
  const app = await buildApp({ env: ctx.env, db: ctx.db, modules: ctx.modules })
  await app.ready()
  cleanups.unshift(() => app.close())
  return { ...ctx, app }
}

const marks = async (ctx: Harness) =>
  (await ctx.db.execute(sql`select place, save::int, title from save_marks order by place`)).rows

describe('the number of the last save written', () => {
  it('refuses a late old save of a note, a day and a task after a restart', async () => {
    let ctx = await setupWith(cleanups)
    const task = await createTask(ctx, await createProject(ctx), 'T')
    await send(ctx, 'POST', '/notes', { id: ID, body: 'first' }, 1)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'latest' }, 3)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'latest' }, 3)
    await send(ctx, 'PATCH', `/tasks/${task}`, { notes: 'latest' }, 3)
    ctx = await restarted(ctx)
    const note = await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'old' }, 2)
    const day = await send(ctx, 'PUT', `/notes/days/${DAY}`, { body: 'old' }, 2)
    const notes = await send(ctx, 'PATCH', `/tasks/${task}`, { notes: 'old' }, 2)
    expect([note.statusCode, day.statusCode, notes.statusCode]).toEqual([200, 200, 200])
    expect(note.json<NoteResponse>().body).toBe('latest')
    expect(day.json<{ note: NoteResponse }>().note.body).toBe('latest')
    expect(notes.json<TaskResponse>().notes).toBe('latest')
    expect(await bodyOf(ctx, ID)).toBe('latest')
  })

  it('is one row for each editor and place, with the name a first write gave', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'POST', '/notes', { id: ID, title: 'Plan', body: 'a' }, 1)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'ab' }, 2)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'abc' }, 5)
    await send(ctx, 'PATCH', `/notes/${ID}`, { body: 'by a script' })
    expect(await marks(ctx)).toEqual([{ place: ID, save: 5, title: 'Plan' }])
  })

  it('goes with its note, and stays for a day, which has another note after', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'POST', '/notes', { id: ID, title: 'Plan', body: 'a' }, 1)
    expect((await send(ctx, 'DELETE', `/notes/${ID}`)).statusCode).toBe(204)
    expect(await marks(ctx)).toEqual([])
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'words' }, 2)
    await send(ctx, 'PUT', `/notes/days/${DAY}`, { body: '' }, 4)
    expect(await marks(ctx)).toEqual([{ place: DAY, save: 4, title: null }])
    // Taken away since: an earlier one does not make it again.
    const late = await send(ctx, 'PUT', `/notes/days/${DAY}`, { id: OTHER, body: 'words' }, 3)
    expect(late.json()).toEqual({ note: null })
  })

  it('counts only once its write is committed', async () => {
    const ctx = await setupWith(cleanups)
    await send(ctx, 'POST', '/notes', { id: ID, body: 'a' }, 1)
    // The note held elsewhere: the newer save waits with its number, and the older one behind it.
    const answers = await expectBlockedWhile(
      ctx,
      (tx) => tx.execute(sql`select 1 from notes where id = ${ID} for update`),
      async () => {
        const newer = send(ctx, 'PATCH', `/notes/${ID}`, { body: 'newer' }, 3)
        await new Promise((done) => setTimeout(done, 50))
        const older = send(ctx, 'PATCH', `/notes/${ID}`, { body: 'older' }, 2)
        return Promise.all([newer, older])
      },
    )
    expect(answers.map((a) => a.json<NoteResponse>().body)).toEqual(['newer', 'newer'])
    expect(await bodyOf(ctx, ID)).toBe('newer')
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
