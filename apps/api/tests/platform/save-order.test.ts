import type { NoteResponse, TaskResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { saveOrder } from '../../src/platform/http/saveOrder'
import { createProject, createTask } from '../helpers/builders'
import { setupWith, type Harness } from '../helpers/harness'

/**
 * A save called back by its page can still arrive after the one sent in its place. Each save of a
 * text says which editor made it and its number there, and a lower number than one already written
 * is not written.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const EDITOR = 'editor-one-0001'
const OTHER = 'editor-two-0002'

const patch = (ctx: Harness, url: string, payload: object, save?: string) =>
  ctx.app.inject({
    method: 'PATCH',
    url: `/api/v1${url}`,
    headers: { ...ctx.authed, ...(save === undefined ? {} : { 'x-ctws-save': save }) },
    payload,
  })

async function aNote(ctx: Harness): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/notes',
    headers: ctx.authed,
    payload: { body: '' },
  })
  return res.json<NoteResponse>().id
}

const bodyOf = async (ctx: Harness, id: string) =>
  (await ctx.app.inject({ url: `/api/v1/notes/${id}`, headers: ctx.authed })).json<NoteResponse>()
    .body

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe('saves of one editor', () => {
  it('writes nothing for one that arrives after a later one, and answers what is stored', async () => {
    const ctx = await setupWith(cleanups)
    const id = await aNote(ctx)
    await patch(ctx, `/notes/${id}`, { body: 'One two' }, `${EDITOR}:2`)
    const late = await patch(ctx, `/notes/${id}`, { body: 'One' }, `${EDITOR}:1`)
    expect(late.statusCode).toBe(200)
    expect(late.json()).toMatchObject({ id, body: 'One two' })
    expect(await bodyOf(ctx, id)).toBe('One two')
    // The same number again is the same save again: not written over what came after it.
    await patch(ctx, `/notes/${id}`, { body: 'One two three' }, 'editor-two-0002:1')
    await patch(ctx, `/notes/${id}`, { body: 'One two' }, `${EDITOR}:2`)
    expect(await bodyOf(ctx, id)).toBe('One two three')
  })

  it('does the same for a task’s notes', async () => {
    const ctx = await setupWith(cleanups)
    const task = await createTask(ctx, await createProject(ctx, 'Atlas'), 'Draft')
    await patch(ctx, `/tasks/${task}`, { notes: 'One two' }, `${EDITOR}:2`)
    const late = await patch(ctx, `/tasks/${task}`, { notes: 'One' }, `${EDITOR}:1`)
    expect(late.statusCode).toBe(200)
    expect(late.json<TaskResponse>().notes).toBe('One two')
  })

  it('keeps the last words when the old save lands a moment after the new one', async () => {
    const ctx = await setupWith(cleanups)
    const id = await aNote(ctx)
    for (let i = 0; i < 60; i++) {
      const newer = patch(ctx, `/notes/${id}`, { body: `${i} new` }, `${EDITOR}:${2 * i + 2}`)
      await pause(i % 6)
      const older = patch(ctx, `/notes/${id}`, { body: `${i} old` }, `${EDITOR}:${2 * i + 1}`)
      await Promise.all([newer, older])
      expect(await bodyOf(ctx, id), `repeat ${i}`).toBe(`${i} new`)
    }
  })

  it('leaves two editors, and a client that says nothing, to the last save', async () => {
    const ctx = await setupWith(cleanups)
    const id = await aNote(ctx)
    await patch(ctx, `/notes/${id}`, { body: 'first tab' }, `${EDITOR}:9`)
    await patch(ctx, `/notes/${id}`, { body: 'second tab' }, `${OTHER}:1`)
    expect(await bodyOf(ctx, id)).toBe('second tab')
    await patch(ctx, `/notes/${id}`, { body: 'a script' })
    expect(await bodyOf(ctx, id)).toBe('a script')
  })

  it('takes no number from a save that was not written', async () => {
    const ctx = await setupWith(cleanups)
    const project = await createProject(ctx, 'Atlas')
    const parent = await createTask(ctx, project, 'Parent')
    await createTask(ctx, project, 'Child', parent)
    // A parent's status is not its own to set: the write is rolled back.
    const refused = await patch(
      ctx,
      `/tasks/${parent}`,
      { notes: 'x', status: 'done' },
      `${EDITOR}:5`,
    )
    expect(refused.statusCode).toBe(422)
    await patch(ctx, `/tasks/${parent}`, { notes: 'kept' }, `${EDITOR}:4`)
    const res = await ctx.app.inject({ url: `/api/v1/tasks/${parent}`, headers: ctx.authed })
    expect(res.json<TaskResponse>().notes).toBe('kept')
  })

  it('pays no heed to a header that is not one', async () => {
    const ctx = await setupWith(cleanups)
    const id = await aNote(ctx)
    await patch(ctx, `/notes/${id}`, { body: 'high' }, `${EDITOR}:1000`)
    const headers = [
      '',
      'nonsense',
      `${EDITOR}`,
      `${EDITOR}:0`,
      `${EDITOR}:-1`,
      `${EDITOR}:1.5`,
      `${EDITOR}:99999999999999999999`,
      `short:1`,
      `${'a'.repeat(5000)}:1`,
      `${EDITOR}:1, ${EDITOR}:2`,
    ]
    for (const header of headers) {
      const res = await patch(ctx, `/notes/${id}`, { body: header }, header)
      expect(res.statusCode, header).toBe(200)
      expect(await bodyOf(ctx, id), header).toBe(header)
    }
  })
})

describe('what is remembered of saves', () => {
  const written = (name: string) => () => Promise.resolve(name)
  const save = (
    inOrder: ReturnType<typeof saveOrder>,
    account: string,
    editor: string,
    n: number,
  ) => inOrder(`${editor}:${n}`, account, 'thing', written('written'), written('stored'))

  it('holds so many editors of an account, letting go of the longest unheard from', async () => {
    const inOrder = saveOrder(() => new Date(0), { each: 2, all: 10 })
    await save(inOrder, 'one', 'editor-a1', 5)
    await save(inOrder, 'one', 'editor-b2', 5)
    await save(inOrder, 'one', 'editor-c3', 5)
    expect(await save(inOrder, 'one', 'editor-c3', 4)).toBe('stored')
    expect(await save(inOrder, 'one', 'editor-a1', 4)).toBe('written')
  })

  it('lets go of none of an account’s for another’s', async () => {
    const inOrder = saveOrder(() => new Date(0), { each: 2, all: 10 })
    await save(inOrder, 'one', 'editor-a1', 5)
    for (const editor of ['editor-b2', 'editor-c3', 'editor-d4', 'editor-e5'])
      await save(inOrder, 'two', editor, 5)
    expect(await save(inOrder, 'one', 'editor-a1', 4)).toBe('stored')
  })

  it('holds so many in all, letting go of an account’s that has the most', async () => {
    const inOrder = saveOrder(() => new Date(0), { each: 3, all: 4 })
    await save(inOrder, 'small', 'editor-a1', 5)
    for (const account of ['two', 'three'])
      for (const editor of ['editor-b2', 'editor-c3', 'editor-d4'])
        await save(inOrder, account, editor, 5)
    expect(await save(inOrder, 'small', 'editor-a1', 4)).toBe('stored')
    expect(await save(inOrder, 'two', 'editor-b2', 4)).toBe('written')
  })

  it('forgets after ten minutes', async () => {
    let now = 0
    const inOrder = saveOrder(() => new Date(now))
    await save(inOrder, 'one', 'editor-a1', 5)
    now = 9 * 60_000
    expect(await save(inOrder, 'one', 'editor-a1', 4)).toBe('stored')
    now = 11 * 60_000
    expect(await save(inOrder, 'one', 'editor-a1', 4)).toBe('written')
  })
})
