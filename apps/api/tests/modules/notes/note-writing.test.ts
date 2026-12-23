import type { NoteResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { expectBlockedWhile, secondUser, setupWith, type Harness } from '../../helpers/harness'

/**
 * What writing a note keeps and refuses: no second copy of its words, nothing of others written
 * over by what the server no longer remembers, and no save too long to be sent.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const DAY = '2026-10-19'
const MINE = '6f1c1a52-58a4-4a53-9d2e-0b7c4f3a9e10'
const THEIRS = '7a2d3b63-69b5-4b64-8e3f-1c8d5a4b0f21'

const post = (ctx: Harness, payload: object) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/notes', headers: ctx.authed, payload })
const putDay = (ctx: Harness, payload: object) =>
  ctx.app.inject({
    method: 'PUT',
    url: `/api/v1/notes/days/${DAY}`,
    headers: ctx.authed,
    payload,
  })
const patch = (ctx: Harness, id: string, payload: object) =>
  ctx.app.inject({ method: 'PATCH', url: `/api/v1/notes/${id}`, headers: ctx.authed, payload })
const bodyOf = async (ctx: Harness, id: string) =>
  (await ctx.app.inject({ url: `/api/v1/notes/${id}`, headers: ctx.authed })).json<NoteResponse>()
    .body

const logged = async (ctx: Harness) =>
  (await ctx.db.execute(sql`select payload::text as p from events where object_type = 'note'`)).rows
    .map((r) => (r as { p: string }).p)
    .join('\n')

/** An app whose clock moves only where the test says. */
async function setup() {
  let now = Date.parse('2026-10-19T09:00:00Z')
  const ctx = await setupWith(cleanups, undefined, { clock: () => new Date((now += 1000)) })
  return { ctx, later: (hours: number) => (now += hours * 3_600_000) }
}

describe('the first words of a note', () => {
  it('are kept nowhere but in the note', async () => {
    const { ctx } = await setup()
    await putDay(ctx, { id: THEIRS, body: 'Secret plan' })
    await putDay(ctx, { id: MINE, body: 'Second secret' })
    await putDay(ctx, { id: MINE, body: 'Second secret, more' })
    await post(ctx, { id: '8b3e4c74-70c6-4c75-9f40-2d9e6b5c1032', body: 'Third secret' })
    expect(await logged(ctx)).toContain('"anchor"')
    expect(await logged(ctx)).not.toMatch(/secret/i)
  })

  it('once forgotten, still take their own place in a note none has touched', async () => {
    const { ctx, later } = await setup()
    await post(ctx, { id: THEIRS, body: 'Theirs' })
    later(25)
    const again = await post(ctx, { id: THEIRS, body: 'Theirs, and on' })
    expect(again.json<NoteResponse>().body).toBe('Theirs, and on')
  })

  it('once forgotten, take nothing from a note written on since', async () => {
    const { ctx, later } = await setup()
    await putDay(ctx, { id: THEIRS, body: 'Theirs' })
    await putDay(ctx, { id: MINE, body: 'Mine' })
    later(25)
    await putDay(ctx, { id: THEIRS, body: 'Theirs' })
    expect(await bodyOf(ctx, THEIRS)).toBe('Theirs\n\nMine')
    await putDay(ctx, { id: THEIRS, body: 'Theirs, and on' })
    expect(await bodyOf(ctx, THEIRS)).toBe('Theirs\n\nMine\n\nTheirs, and on')
  })

  it('are not another account’s to meet', async () => {
    const { ctx } = await setup()
    await post(ctx, { id: THEIRS, body: 'Theirs' })
    const other = await secondUser(ctx)
    const res = await post(other, { id: THEIRS, body: 'Mine' })
    expect(res.statusCode, res.body).toBe(409)
    expect(await bodyOf(ctx, THEIRS)).toBe('Theirs')
  })
})

describe('a long note', () => {
  it('keeps both of two writers, though it is then longer than a save may be', async () => {
    const { ctx } = await setup()
    await putDay(ctx, { id: THEIRS, body: 'a'.repeat(60_000) })
    const res = await putDay(ctx, { id: MINE, body: 'b'.repeat(60_000) })
    expect(res.statusCode, res.body).toBe(200)
    expect((await bodyOf(ctx, THEIRS)).length).toBe(120_002)
    // Cut down to size, what was taken from it is longer than a note may be.
    const cut = await patch(ctx, THEIRS, {
      body: 'short',
      from: [{ save: null, at: 0, taken: 'x'.repeat(120_002), put: 5 }],
    })
    expect(cut.statusCode, cut.body).toBe(200)
  })

  it('takes a save that tells of many long texts', async () => {
    const { ctx } = await setup()
    await post(ctx, { id: THEIRS, body: 'x' })
    const long = '字'.repeat(100_000)
    const res = await patch(ctx, THEIRS, {
      body: long,
      from: Array.from({ length: 20 }, (_, n) => ({
        save: n || null,
        at: 0,
        taken: long,
        put: long.length,
      })),
    })
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200)
  })
})

it('ticks an item without undoing what is being written beside it', async () => {
  const { ctx } = await setup()
  await post(ctx, { id: THEIRS, body: '- [ ] one' })
  const res = await expectBlockedWhile(
    ctx,
    (tx) => tx.execute(sql`update notes set body = ${'- [ ] one\nand more'} where id = ${THEIRS}`),
    () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/notes/${THEIRS}/tick`,
        headers: ctx.authed,
        payload: { line: 0, text: 'one' },
      }),
  )
  expect(res.statusCode, res.body).toBe(200)
  expect(await bodyOf(ctx, THEIRS)).toBe('- [x] one\nand more')
})
