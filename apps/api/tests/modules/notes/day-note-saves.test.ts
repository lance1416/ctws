import type { NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A day's note is written by its day, so it can be made, taken away and made again. Saves of one
 * editor keep their order through that, and writes that meet are all answered.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const DAY = '2026-10-22'
const EDITOR = 'editor-one-0001'
const saveHeader = (n?: number): Record<string, string> =>
  n === undefined ? {} : { 'x-ctws-save': `${EDITOR}:${n}` }

const put = (ctx: Harness, body: string, n?: number) =>
  ctx.app.inject({
    method: 'PUT',
    url: `/api/v1/notes/days/${DAY}`,
    headers: { ...ctx.authed, ...saveHeader(n) },
    payload: { body },
  })

const patch = (ctx: Harness, id: string, body: string, n: number) =>
  ctx.app.inject({
    method: 'PATCH',
    url: `/api/v1/notes/${id}`,
    headers: { ...ctx.authed, ...saveHeader(n) },
    payload: { body },
  })

const stored = async (ctx: Harness) =>
  (await ctx.app.inject({ url: `/api/v1/notes/days/${DAY}`, headers: ctx.authed })).json<{
    note: NoteResponse | null
  }>().note

describe("the order of a day note's saves", () => {
  it('leaves the later words when an earlier save arrives after them', async () => {
    const ctx = await setupWith(cleanups)
    await put(ctx, 'One two', 3)
    const late = await put(ctx, 'One', 2)
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toMatchObject({ note: { body: 'One two' } })
    expect((await stored(ctx))?.body).toBe('One two')
    // Nor does a late blank one take the note away.
    expect((await put(ctx, '', 1)).statusCode).toBe(200)
    expect((await stored(ctx))?.body).toBe('One two')
  })

  it('does not make a note again that a later save took away', async () => {
    const ctx = await setupWith(cleanups)
    await put(ctx, 'One', 1)
    await put(ctx, '', 3)
    const late = await put(ctx, 'One two', 2)
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toEqual({ note: null })
    expect(await stored(ctx)).toBeNull()
    await put(ctx, 'Again', 4)
    expect((await stored(ctx))?.body).toBe('Again')
  })

  it('is one order whether a save names the day or the note', async () => {
    const ctx = await setupWith(cleanups)
    const id = (await put(ctx, 'One', 1)).json<{ note: NoteResponse }>().note.id
    await patch(ctx, id, 'One two three', 3)
    await put(ctx, 'One two', 2)
    expect((await stored(ctx))?.body).toBe('One two three')
    await put(ctx, 'Five', 5)
    await patch(ctx, id, 'Four', 4)
    expect((await stored(ctx))?.body).toBe('Five')
  })
})

describe("writes of a day's note that meet", () => {
  it('answers twenty first saves at once, and keeps one note', async () => {
    const ctx = await setupWith(cleanups)
    const bodies = Array.from({ length: 20 }, (_, i) => `words ${i}`)
    const answers = await Promise.all(bodies.map((body) => put(ctx, body)))
    expect(answers.map((a) => a.statusCode)).toEqual(bodies.map(() => 200))
    const ids = answers.map((a) => a.json<{ note: NoteResponse }>().note.id)
    expect(new Set(ids).size).toBe(1)
    expect(bodies).toContain((await stored(ctx))?.body)
  })

  it('answers writes and blanks that cross', async () => {
    const ctx = await setupWith(cleanups)
    await put(ctx, 'there')
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) => put(ctx, i % 2 ? '' : `words ${i}`)),
    )
    expect(answers.map((a) => a.statusCode)).toEqual(Array.from({ length: 20 }, () => 200))
  })
})
