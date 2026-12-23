import type { NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { secondUser, setupWith, type Harness } from '../../helpers/harness'

/**
 * A page gives a new note its id as its editor opens. A create sent again, its answer lost or its
 * words added to since, writes that note: there is one, with the words of the latest.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const ID = '6f1c1a52-58a4-4a53-9d2e-0b7c4f3a9e10'
const AT = '2026-10-19T09:00'
const EDITOR = 'editor-one-0001'

const post = (ctx: Harness, payload: object, n?: number) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/notes',
    headers: { ...ctx.authed, ...(n === undefined ? {} : { 'x-ctws-save': `${EDITOR}:${n}` }) },
    payload,
  })

const all = async (ctx: Harness) =>
  (await ctx.app.inject({ url: '/api/v1/notes', headers: ctx.authed })).json<{
    notes: NoteResponse[]
  }>().notes

const remove = (ctx: Harness, id: string) =>
  ctx.app.inject({ method: 'DELETE', url: `/api/v1/notes/${id}`, headers: ctx.authed })

describe('a create sent again', () => {
  it('makes the note with the id the page gave it, and writes that one after', async () => {
    const ctx = await setupWith(cleanups)
    const first = await post(ctx, { id: ID, title: null, body: 'One' }, 1)
    expect(first.statusCode, first.body).toBe(201)
    expect(first.json()).toMatchObject({ id: ID, body: 'One' })
    const again = await post(ctx, { id: ID, title: 'Plan', body: 'One two' }, 2)
    expect(again.statusCode, again.body).toBe(200)
    expect(await all(ctx)).toMatchObject([{ id: ID, title: 'Plan', body: 'One two' }])
    // Emptied since, it is written empty.
    await post(ctx, { id: ID, title: null, body: '' }, 3)
    expect(await all(ctx)).toMatchObject([{ id: ID, title: null, body: '' }])
  })

  it('does not put earlier words over later ones', async () => {
    const ctx = await setupWith(cleanups)
    await post(ctx, { id: ID, body: 'One two' }, 2)
    const late = await post(ctx, { id: ID, body: 'One' }, 1)
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toMatchObject({ id: ID, body: 'One two' })
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/notes/${ID}`,
      headers: { ...ctx.authed, 'x-ctws-save': `${EDITOR}:4` },
      payload: { body: 'Four' },
    })
    await post(ctx, { id: ID, body: 'Three' }, 3)
    expect(await all(ctx)).toMatchObject([{ body: 'Four' }])
  })

  it('makes one note of twenty at once', async () => {
    const ctx = await setupWith(cleanups)
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) => post(ctx, { id: ID, body: `words ${i}` })),
    )
    expect(answers.map((a) => a.statusCode).sort()).toEqual([
      ...Array.from({ length: 19 }, () => 200),
      201,
    ])
    expect(await all(ctx)).toHaveLength(1)
  })

  it('does not bring back a note deleted since', async () => {
    const ctx = await setupWith(cleanups)
    await post(ctx, { id: ID, body: 'One' }, 1)
    await remove(ctx, ID)
    expect((await post(ctx, { id: ID, body: 'One two' }, 2)).statusCode).toBe(404)
    expect((await post(ctx, { id: ID, body: 'One' })).statusCode).toBe(404)
    expect(await all(ctx)).toEqual([])
  })

  it('leaves another account’s note alone', async () => {
    const ctx = await setupWith(cleanups)
    await post(ctx, { id: ID, body: 'Mine' })
    const other = await secondUser(ctx)
    const res = await post(other, { id: ID, body: 'Theirs' })
    expect(res.statusCode, res.body).toBe(409)
    expect(await all(other)).toEqual([])
    expect(await all(ctx)).toMatchObject([{ body: 'Mine' }])
  })

  it('is one meeting note, with all the words written before it was found', async () => {
    const ctx = await setupWith(cleanups)
    const { meetingId } = await createMeeting(ctx, { startsLocal: AT })
    const anchor = { type: 'meeting', id: meetingId, occurrenceId: AT }
    await post(ctx, { id: ID, body: 'Hello', anchor }, 1)
    const more = await post(ctx, { id: ID, body: 'Hello and more', anchor }, 2)
    expect(more.statusCode, more.body).toBe(200)
    await post(ctx, { id: ID, body: 'Hello', anchor }, 1)
    expect(await all(ctx)).toMatchObject([{ id: ID, body: 'Hello and more' }])
  })

  it('writes the occurrence’s note where another tab made it, under its id', async () => {
    const ctx = await setupWith(cleanups)
    const { meetingId } = await createMeeting(ctx, { startsLocal: AT })
    const anchor = { type: 'meeting', id: meetingId, occurrenceId: AT }
    const theirs = (await post(ctx, { body: 'Theirs', anchor })).json<NoteResponse>().id
    const mine = await post(ctx, { id: ID, body: 'Mine', anchor }, 1)
    expect(mine.json()).toMatchObject({ id: theirs, body: 'Mine' })
    expect((await post(ctx, { id: ID, body: 'Mine too', anchor }, 2)).json()).toMatchObject({
      id: theirs,
    })
    expect(await all(ctx)).toMatchObject([{ id: theirs, body: 'Mine too' }])
  })
})
