import type { NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A meeting's occurrence has one note. A create for one that has a note, from another tab or
 * device, adds its words to that one, and is answered with it. A create with no id, as an older
 * page sends it, makes a second note: that page would save over words it was never shown.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const FIRST = '2026-10-19T09:00'
const NEXT = '2026-10-26T09:00'
const EDITOR = 'editor-one-0001'
const OTHER = 'editor-two-0002'
const MINE = '6f1c1a52-58a4-4a53-9d2e-0b7c4f3a9e10'
const THEIRS = '7a2d3b63-69b5-4b64-8e3f-1c8d5a4b0f21'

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
  payload: { id?: string; body: string; title?: string | null },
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

const patch = (ctx: Harness, id: string, body: string, n: number, editor = EDITOR) =>
  ctx.app.inject({
    method: 'PATCH',
    url: `/api/v1/notes/${id}`,
    headers: { ...ctx.authed, ...saveHeader(n, editor) },
    payload: { body },
  })

const notesOn = async (ctx: Harness, meetingId: string) =>
  (
    await ctx.app.inject({ url: `/api/v1/notes?anchor=meeting:${meetingId}`, headers: ctx.authed })
  ).json<{ notes: NoteResponse[] }>().notes

const bodies = async (ctx: Harness, meetingId: string) =>
  (await notesOn(ctx, meetingId)).map((n) => n.body)

describe('a create for an occurrence that has a note', () => {
  it('adds its words to that note, and is answered with it', async () => {
    const { ctx, meeting } = await setup()
    const full = 'Decided: ship Friday.\n\n- [ ] tell Lena\n- [ ] freeze the schema'
    const first = await post(ctx, meeting, { id: THEIRS, title: 'Minutes', body: full })
    expect(first.statusCode, first.body).toBe(201)
    const send = () => post(ctx, meeting, { id: MINE, body: 'x' }, { n: 1, editor: OTHER })
    for (const again of [await send(), await send()]) {
      expect(again.statusCode, again.body).toBe(200)
      expect(again.json()).toMatchObject({
        id: THEIRS,
        title: 'Minutes',
        body: `${full}\n\nx`,
      })
    }
    expect(await bodies(ctx, meeting)).toEqual([`${full}\n\nx`])
  })

  it('has both texts, once, when two first creates meet', async () => {
    const { ctx, meeting } = await setup()
    const sent = [
      { id: MINE, body: 'Mine' },
      { id: THEIRS, body: 'Theirs' },
    ]
    const answers = await Promise.all(sent.map((p) => post(ctx, meeting, p)))
    expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 201])
    const [body, ...more] = await bodies(ctx, meeting)
    expect([body!.split('\n\n').sort(), more]).toEqual([['Mine', 'Theirs'], []])
  })
  it('makes one note of twenty at once', async () => {
    const { ctx, meeting } = await setup()
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        post(ctx, meeting, {
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          body: `words ${i}`,
        }),
      ),
    )
    expect(answers.map((a) => a.statusCode).sort()).toEqual(
      [201, ...Array.from({ length: 19 }, () => 200)].sort(),
    )
    expect(await notesOn(ctx, meeting)).toHaveLength(1)
  })

  it('makes a second note for one with no id, and its saves leave the first alone', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: THEIRS, body: 'Theirs' })
    const older = await post(ctx, meeting, { body: 'Mine' }, { n: 1, editor: OTHER })
    expect(older.statusCode, older.body).toBe(201)
    await patch(ctx, older.json<NoteResponse>().id, 'Mine, and on', 2, OTHER)
    expect((await bodies(ctx, meeting)).sort()).toEqual(['Mine, and on', 'Theirs'])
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
    await post(ctx, meeting, { id: MINE, body: 'One two' }, { n: 2 })
    const late = await post(ctx, meeting, { id: MINE, body: 'One' }, { n: 1 })
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toMatchObject({ body: 'One two' })
    expect(await bodies(ctx, meeting)).toEqual(['One two'])
  })

  it('is one order whether a save makes the note or names it', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: MINE, body: 'One' })
    await patch(ctx, MINE, 'One two three', 3)
    await post(ctx, meeting, { id: MINE, body: 'One two' }, { n: 2 })
    expect(await bodies(ctx, meeting)).toEqual(['One two three'])
  })

  it('writes nothing for a late create that a save of the note has passed', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: THEIRS, body: 'Theirs' })
    await patch(ctx, THEIRS, 'Theirs and mine', 2)
    const late = await post(ctx, meeting, { id: MINE, body: 'Mine' }, { n: 1 })
    expect(late.statusCode, late.body).toBe(200)
    expect(await bodies(ctx, meeting)).toEqual(['Theirs and mine'])
  })

  it('changes only what the body changed, where it says what it was written from', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: MINE, body: 'One' }, { n: 1 })
    await post(ctx, meeting, { id: THEIRS, body: 'Theirs' }, { n: 1, editor: OTHER })
    const save = (body: string, n: number, from: object[]) =>
      ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/notes/${MINE}`,
        headers: { ...ctx.authed, ...saveHeader(n, EDITOR) },
        payload: { body, from },
      })
    // From the text it last read, `One`: the other's words are not known to it.
    const read = { save: null, at: 3, taken: '' }
    const two = await save('One two', 2, [{ ...read, put: 4 }])
    expect(two.json()).toMatchObject({ body: 'One two\n\nTheirs' })
    // That answer lost, from the save it may have written.
    const three = await save('One two three', 3, [
      { ...read, put: 10 },
      { save: 2, at: 7, taken: '', put: 6 },
    ])
    expect(three.json()).toMatchObject({ body: 'One two three\n\nTheirs' })
    // Its own words taken away, and no others.
    const none = await save('', 4, [{ save: null, at: 0, taken: 'One two three', put: 0 }])
    expect(none.json()).toMatchObject({ body: 'Theirs' })
  })

  it('does not write a save again over what came after it', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: MINE, body: 'One' })
    await patch(ctx, MINE, 'One two', 2)
    await patch(ctx, MINE, 'One two three', 1, OTHER)
    await patch(ctx, MINE, 'One two', 2)
    expect(await bodies(ctx, meeting)).toEqual(['One two three'])
  })
  it('does not make a deleted note again from a save that a later one passed', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { body: 'Two' }, { n: 2 })
    const { id } = (await notesOn(ctx, meeting))[0]!
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/notes/${id}`, headers: ctx.authed })
    expect((await post(ctx, meeting, { body: 'One' }, { n: 1 })).statusCode).toBe(404)
    expect(await notesOn(ctx, meeting)).toEqual([])
    expect((await post(ctx, meeting, { body: 'Three' }, { n: 3 })).statusCode).toBe(201)
  })
})
