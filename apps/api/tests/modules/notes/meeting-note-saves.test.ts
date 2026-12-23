import type { NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A meeting's occurrence has one note. A second first save, from another tab or one that lost the
 * first's answer, writes that one; saves of one editor keep the order they were made in.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const FIRST = '2026-10-19T09:00'
const NEXT = '2026-10-26T09:00'
const EDITOR = 'editor-one-0001'
const OTHER = 'editor-two-0002'

async function setup() {
  const ctx = await setupWith(cleanups)
  const { meetingId } = await createMeeting(ctx, { title: 'Atlas weekly', startsLocal: FIRST })
  return { ctx, meeting: meetingId! }
}

const saveHeader = (n: number | undefined, editor: string): Record<string, string> =>
  n === undefined ? {} : { 'x-ctws-save': `${editor}:${n}` }

const post = (
  ctx: Harness,
  meetingId: string,
  payload: { body: string; title?: string | null },
  { at = FIRST as string | null, n = undefined as number | undefined, editor = EDITOR } = {},
) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/notes',
    headers: { ...ctx.authed, ...saveHeader(n, editor) },
    payload: {
      ...payload,
      anchor: { type: 'meeting', id: meetingId, ...(at ? { occurrenceId: at } : {}) },
    },
  })

const patch = (ctx: Harness, id: string, body: string, n: number) =>
  ctx.app.inject({
    method: 'PATCH',
    url: `/api/v1/notes/${id}`,
    headers: { ...ctx.authed, ...saveHeader(n, EDITOR) },
    payload: { body },
  })

const notesOn = async (ctx: Harness, meetingId: string) =>
  (
    await ctx.app.inject({ url: `/api/v1/notes?anchor=meeting:${meetingId}`, headers: ctx.authed })
  ).json<{ notes: NoteResponse[] }>().notes

const bodies = async (ctx: Harness, meetingId: string) =>
  (await notesOn(ctx, meetingId)).map((n) => n.body)

describe("first saves of a meeting's note", () => {
  it('writes the note that is there, and keeps the last words', async () => {
    const { ctx, meeting } = await setup()
    const first = await post(ctx, meeting, { body: 'From one tab' }, { n: 1 })
    expect(first.statusCode, first.body).toBe(201)
    const second = await post(ctx, meeting, { body: 'From the other' }, { n: 1, editor: OTHER })
    expect(second.statusCode, second.body).toBe(200)
    expect(second.json()).toMatchObject({
      id: first.json<NoteResponse>().id,
      body: 'From the other',
    })
    expect(await bodies(ctx, meeting)).toEqual(['From the other'])
  })

  it('makes one note of twenty at once', async () => {
    const { ctx, meeting } = await setup()
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) => post(ctx, meeting, { body: `words ${i}` })),
    )
    expect(answers.map((a) => a.statusCode).sort()).toEqual([
      ...Array.from({ length: 19 }, () => 200),
      201,
    ])
    expect(new Set(answers.map((a) => a.json<NoteResponse>().id)).size).toBe(1)
    expect(await notesOn(ctx, meeting)).toHaveLength(1)
  })

  it('keeps a name the note has, and leaves its words to a blank save', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { title: 'Minutes', body: 'One' })
    await post(ctx, meeting, { body: 'Two' })
    await post(ctx, meeting, { title: null, body: '' })
    expect(await notesOn(ctx, meeting)).toMatchObject([{ title: 'Minutes', body: 'Two' }])
  })

  it('is a note to each occurrence, and to the series as many as are made', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { body: 'first' })
    expect((await post(ctx, meeting, { body: 'next' }, { at: NEXT })).statusCode).toBe(201)
    await post(ctx, meeting, { body: 'series' }, { at: null })
    expect((await post(ctx, meeting, { body: 'series too' }, { at: null })).statusCode).toBe(201)
    expect(await notesOn(ctx, meeting)).toHaveLength(4)
  })
})

describe("the order of a meeting note's saves", () => {
  it('leaves the later words when an earlier first save arrives after them', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { body: 'One two' }, { n: 2 })
    const late = await post(ctx, meeting, { body: 'One' }, { n: 1 })
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toMatchObject({ body: 'One two' })
    expect(await bodies(ctx, meeting)).toEqual(['One two'])
  })

  it('is one order whether a save makes the note or names it', async () => {
    const { ctx, meeting } = await setup()
    const id = (await post(ctx, meeting, { body: 'One' })).json<NoteResponse>().id
    await patch(ctx, id, 'One two three', 3)
    await post(ctx, meeting, { body: 'One two' }, { n: 2 })
    expect(await bodies(ctx, meeting)).toEqual(['One two three'])
    await post(ctx, meeting, { body: 'Five' }, { n: 5 })
    await patch(ctx, id, 'Four', 4)
    expect(await bodies(ctx, meeting)).toEqual(['Five'])
  })

  it('does not make a deleted note again from a save that a later one passed', async () => {
    const { ctx, meeting } = await setup()
    const id = (await post(ctx, meeting, { body: 'Two' }, { n: 2 })).json<NoteResponse>().id
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/notes/${id}`, headers: ctx.authed })
    expect((await post(ctx, meeting, { body: 'One' }, { n: 1 })).statusCode).toBe(404)
    expect(await notesOn(ctx, meeting)).toEqual([])
    expect((await post(ctx, meeting, { body: 'Three' }, { n: 3 })).statusCode).toBe(201)
  })
})
