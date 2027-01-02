import type { NoteResponse } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../../src/app'
import { hubSource } from '../../../src/modules'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A save lands, its answer is lost, and the server has forgotten it by the next one: minutes
 * later, or restarted. What its writer has deleted or corrected since does not come back.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const DAY = '2026-10-19'
const AT = '2026-10-19T09:00'
const MINE = '6f1c1a52-58a4-4a53-9d2e-0b7c4f3a9e10'
const THEIRS = '7a2d3b63-69b5-4b64-8e3f-1c8d5a4b0f21'

async function setup() {
  let now = Date.parse('2026-10-19T09:00:00Z')
  const clock = () => new Date((now += 1000))
  let ctx = await setupWith(cleanups, undefined, { clock })
  const { meetingId } = await createMeeting(ctx, { title: 'Atlas weekly', startsLocal: AT })
  /** The same database, and nothing remembered: as after a restart or an upgrade. */
  async function restart() {
    const app = await buildApp({
      env: ctx.env,
      db: ctx.db,
      modules: ctx.modules,
      hub: hubSource,
      clock,
    })
    await app.ready()
    cleanups.unshift(() => app.close())
    ctx = { ...ctx, app }
  }
  return {
    ctx: () => ctx,
    meeting: meetingId!,
    later: (minutes: number) => (now += minutes * 60_000),
    restart,
    /** No note, and a server that remembers none. */
    async cleared() {
      await ctx.db.execute(sql`delete from notes`)
      await ctx.db.execute(sql`delete from tombstones`)
      await ctx.db.execute(sql`delete from save_marks`)
      await restart()
    },
  }
}
type Server = Awaited<ReturnType<typeof setup>>

const send = (
  ctx: Harness,
  method: 'POST' | 'PUT' | 'PATCH',
  url: string,
  payload: object,
  n = 0,
) =>
  ctx.app.inject({
    method,
    url: `/api/v1/notes${url}`,
    headers: { ...ctx.authed, ...(n ? { 'x-ctws-save': `editor-one-0001:${n}` } : {}) },
    payload,
  })

const bodyOf = async (ctx: Harness, id: string) =>
  (await ctx.app.inject({ url: `/api/v1/notes/${id}`, headers: ctx.authed })).json<NoteResponse>()
    .body

/** A save a page sent and got no answer to; `lands` says whether the server carried it out. */
type Unanswered = { body: string; lands: boolean }

/** What a page says its `body` was written from, as the web does. */
const from = (known: string | null, unclear: Unanswered[], body: string) => [
  ...(known === null ? [] : [{ save: null, ...textChange(known, body) }]),
  ...unclear.map((u, i) => ({ save: i + 1, ...textChange(u.body, body) })),
]

// Never landed, and another writes some of the same words: they are the other's, and stay.
const UNSENT = 'start\nCall Ann about the party'
const OTHERS = 'start\nCall the bank about the loan'

const KINDS = ['note', 'meeting', 'day'] as const
type Kind = (typeof KINDS)[number]

/** A note of each kind, its page knowing it as `body`. */
async function written(at: Server, kind: Kind, body: string) {
  const ctx = at.ctx()
  const res =
    kind === 'day'
      ? await send(ctx, 'PUT', `/days/${DAY}`, { id: THEIRS, body })
      : await send(ctx, 'POST', '', {
          id: THEIRS,
          body,
          ...(kind === 'meeting' && {
            anchor: { type: 'meeting', id: at.meeting, occurrenceId: AT },
          }),
        })
  expect(res.statusCode, res.body).toBeLessThan(300)
  const save = (payload: object, n = 0) =>
    kind === 'day'
      ? send(at.ctx(), 'PUT', `/days/${DAY}`, payload, n)
      : send(at.ctx(), 'PATCH', `/${THEIRS}`, payload, n)
  return { save, body: () => bodyOf(at.ctx(), THEIRS) }
}

const lands = (body: string) => ({ body, lands: true })
const lost = (body: string) => ({ body, lands: false })

/** The page knows `start`; what it then sent, and what it has written by the time it is heard. */
const CASES: [string, Unanswered[], string][] = [
  ['a line deleted', [lands('start\nwrong words')], 'start'],
  ['a word corrected', [lands('start\nHelo there')], 'start\nHello there'],
  ['only the first landed', [lands('start\nwrong'), lost('start\nwrong words')], 'start'],
  ['only the second landed', [lost('start\nwrong'), lands('start\nwrong words')], 'start'],
  ['both landed', [lands('start\nHelo'), lands('start\nHelo there')], 'start\nHello there'],
  ['the first corrected', [lands('start\nHelo'), lost('start\nHelo there')], 'start\nHello there'],
  ['none landed', [lost('start\nwrong words')], 'start\nnew'],
  ['a line added again', [lands('start\nalpha'), lands('start')], 'start\nalpha'],
  [
    'nineteen, the first of them landed',
    Array.from({ length: 19 }, (_, n) => ({ body: `start\nw${'x'.repeat(n)}`, lands: n === 0 })),
    'start',
  ],
]

describe.each(KINDS)('a %s saved again after the server forgot', (kind) => {
  it('takes no word of another’s for one it sent that never landed', async () => {
    const at = await setup()
    const note = await written(at, kind, 'start')
    // No restart: no save of this editor has been written, so none is the last.
    await note.save({ body: OTHERS })
    const res = await note.save({ body: 'start', from: from('start', [lost(UNSENT)], 'start') }, 2)
    expect(res.statusCode, res.body).toBe(200)
    expect(await note.body()).toBe(OTHERS)
  })

  it.each(CASES)('%s', async (_, unclear, body) => {
    const at = await setup()
    for (const others of [false, true])
      for (const forget of ['later', 'restart'] as const) {
        await at.cleared()
        const note = await written(at, kind, 'start')
        for (const [i, u] of unclear.entries())
          if (u.lands) {
            await note.save(
              { body: u.body, from: from('start', unclear.slice(0, i), u.body) },
              i + 1,
            )
            expect(await note.body()).toBe(u.body)
          }
        // Another writes above, with no number of its own.
        if (others) await note.save({ body: `top\n${await note.body()}` })
        if (forget === 'later') at.later(11)
        else await at.restart()
        const res = await note.save(
          { body, from: from('start', unclear, body) },
          unclear.length + 1,
        )
        expect(res.statusCode, res.body).toBe(200)
        expect(await note.body(), `${forget}, others: ${others}`).toBe(
          others ? `top\n${body}` : body,
        )
      }
  })
})

/** A first write: all the page's words under its own id, and what it sent of them before. */
const first = (at: Server, kind: Kind, body: string, unclear: Unanswered[], n: number) => {
  const sent = unclear.length > 0 ? { from: from('', unclear, body) } : {}
  const payload = { id: MINE, body, ...sent }
  return kind === 'day'
    ? send(at.ctx(), 'PUT', `/days/${DAY}`, payload, n)
    : send(
        at.ctx(),
        'POST',
        '',
        {
          ...payload,
          ...(kind === 'meeting' && {
            anchor: { type: 'meeting', id: at.meeting, occurrenceId: AT },
          }),
        },
        n,
      )
}

/** The note a write is answered with: a day's is under `note`. */
function shown(res: { json: <T>() => T }): NoteResponse {
  const answer = res.json<NoteResponse | { note: NoteResponse }>()
  return 'note' in answer ? answer.note : answer
}

/** What the page sent first, and what it has by the time it is heard. */
const FIRSTS: [string, Unanswered[], string][] = [
  ['a line deleted', [lands('one\nwrong words')], 'one'],
  ['a word corrected', [lands('Helo there')], 'Hello there'],
  ['only the first landed', [lands('Helo'), lost('Helo there')], 'Hello there'],
  ['only the second landed', [lost('Helo'), lands('Helo there')], 'Hello there'],
  ['both landed', [lands('Helo'), lands('Helo there')], 'Hello there'],
  ['none landed', [lost('wrong words')], 'new'],
  ['sent again as it was', [lands('one\ntwo')], 'one\ntwo'],
]

describe.each(KINDS)('a first write of a %s sent again after the server forgot', (kind) => {
  // A note on its own has a note for each id: there is none of another's to meet.
  const meets = kind === 'note' ? [false] : [false, true]

  it.each(FIRSTS)('%s', async (_, unclear, body) => {
    const at = await setup()
    for (const meet of meets)
      for (const forget of ['later', 'restart'] as const) {
        await at.cleared()
        if (meet) await written(at, kind, 'Theirs')
        for (const [i, u] of unclear.entries())
          if (u.lands) {
            const sent = await first(at, kind, u.body, unclear.slice(0, i), i + 1)
            expect(shown(sent).body).toBe(meet ? `Theirs\n\n${u.body}` : u.body)
          }
        if (forget === 'later') at.later(25 * 60)
        else await at.restart()
        const res = await first(at, kind, body, unclear, unclear.length + 1)
        expect(res.statusCode, res.body).toBeLessThan(300)
        expect(shown(res).body, `${forget}, met: ${meet}`).toBe(meet ? `Theirs\n\n${body}` : body)
      }
  })

  it('takes no word of another’s for one it sent that never landed', async () => {
    const at = await setup()
    await first(at, kind, 'start', [], 1)
    const made = kind === 'day' ? `/days/${DAY}` : `/${MINE}`
    await send(at.ctx(), kind === 'day' ? 'PUT' : 'PATCH', made, { body: OTHERS })
    await at.restart()
    await first(at, kind, 'start', [lands('start'), lost(UNSENT)], 3)
    expect(await bodyOf(at.ctx(), MINE)).toBe(OTHERS)
  })

  it('keeps what another wrote since in the note it made', async () => {
    const at = await setup()
    await first(at, kind, 'Helo there', [], 1)
    const made = kind === 'day' ? '/days/' + DAY : `/${MINE}`
    const method = kind === 'day' ? 'PUT' : 'PATCH'
    await send(at.ctx(), method, made, { body: 'Helo there\nby another' })
    await at.restart()
    await first(at, kind, 'Hello there', [lands('Helo there')], 2)
    expect(await bodyOf(at.ctx(), MINE)).toBe('Hello there\nby another')
  })
})
