import { NOTE_EXISTS, noteExistsProblem, type NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A meeting's occurrence has one note. A create for one that has a note, from another tab or
 * device, is refused with that note and changes nothing: its page has the words of both to join.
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

/** A refusal as the page reads it, whole. */
const refused = (res: Awaited<ReturnType<typeof post>>) => {
  expect(res.statusCode, res.body).toBe(409)
  expect(res.headers['content-type']).toContain('application/problem+json')
  return noteExistsProblem.parse(res.json())
}

describe('a create for an occurrence that has a note', () => {
  it('is refused with that note, and changes nothing', async () => {
    const { ctx, meeting } = await setup()
    const full = 'Decided: ship Friday.\n\n- [ ] tell Lena\n- [ ] freeze the schema'
    const first = await post(ctx, meeting, { id: THEIRS, title: 'Minutes', body: full })
    expect(first.statusCode, first.body).toBe(201)
    const made = first.json<NoteResponse>()
    const again = await post(ctx, meeting, { id: MINE, body: 'x' }, { n: 1, editor: OTHER })
    expect(refused(again)).toEqual({
      type: NOTE_EXISTS,
      title: 'This meeting date already has a note',
      status: 409,
      note: { id: THEIRS, title: 'Minutes', body: full, updatedAt: made.updatedAt },
    })
    expect(await notesOn(ctx, meeting)).toEqual([made])
  })

  it('is refused again when sent again, and when it names no note', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: THEIRS, body: 'Theirs' })
    const send = () => post(ctx, meeting, { id: MINE, body: 'Mine' }, { n: 1, editor: OTHER })
    refused(await send())
    expect(refused(await send()).note.body).toBe('Theirs')
    expect(refused(await post(ctx, meeting, { body: 'Mine' })).note.id).toBe(THEIRS)
    expect(await bodies(ctx, meeting)).toEqual(['Theirs'])
  })

  it('leaves both texts known when two first creates meet', async () => {
    const { ctx, meeting } = await setup()
    const sent = [
      { id: MINE, body: 'Mine' },
      { id: THEIRS, body: 'Theirs' },
    ]
    const answers = await Promise.all(sent.map((p) => post(ctx, meeting, p)))
    expect(answers.map((a) => a.statusCode).sort()).toEqual([201, 409])
    const won = answers.findIndex((a) => a.statusCode === 201)
    // The one refused is told the other's words, and still has its own.
    expect(refused(answers[1 - won]!).note).toMatchObject(sent[won]!)
    expect(await bodies(ctx, meeting)).toEqual([sent[won]!.body])
  })

  it('makes one note of twenty at once', async () => {
    const { ctx, meeting } = await setup()
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) => post(ctx, meeting, { body: `words ${i}` })),
    )
    expect(answers.map((a) => a.statusCode).sort()).toEqual([
      201,
      ...Array.from({ length: 19 }, () => 409),
    ])
    expect(await notesOn(ctx, meeting)).toHaveLength(1)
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
    await post(ctx, meeting, { id: MINE, body: 'Five' }, { n: 5 })
    await patch(ctx, MINE, 'Four', 4)
    expect(await bodies(ctx, meeting)).toEqual(['Five'])
  })

  it('refuses a late create that another note has passed', async () => {
    const { ctx, meeting } = await setup()
    await post(ctx, meeting, { id: THEIRS, body: 'Theirs' })
    // Joined in the page and saved to that note; the create it was refused for arrives last.
    await patch(ctx, THEIRS, 'Theirs and mine', 2)
    refused(await post(ctx, meeting, { id: MINE, body: 'Mine' }, { n: 1 }))
    expect(await bodies(ctx, meeting)).toEqual(['Theirs and mine'])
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
