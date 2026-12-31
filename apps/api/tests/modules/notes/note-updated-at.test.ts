import type { NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A page takes a read of a note as newer by when it was edited, so that never goes back: a request
 * that started first can be the last to write.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const NOON = new Date('2026-10-22T12:00:00Z')
const EARLIER = new Date('2026-10-22T11:59:00Z')

async function setup() {
  const clock = { now: NOON }
  const ctx = await setupWith(cleanups, undefined, { clock: () => clock.now })
  return { ctx, clock }
}

const send = async (
  ctx: Harness,
  method: 'POST' | 'PATCH' | 'PUT',
  url: string,
  payload: object,
) => {
  const res = await ctx.app.inject({ method, url: `/api/v1${url}`, headers: ctx.authed, payload })
  expect(res.statusCode, res.body).toBeLessThan(300)
  return res.json()
}

const read = async (ctx: Harness, id: string) =>
  (await ctx.app.inject({ url: `/api/v1/notes/${id}`, headers: ctx.authed })).json<NoteResponse>()

const at = (note: { updatedAt: string }) => Date.parse(note.updatedAt)

describe('when a note was edited', () => {
  it('is later after each write, though the clock it was written by is behind', async () => {
    const { ctx, clock } = await setup()
    const made = (await send(ctx, 'POST', '/notes', { body: 'One' })) as NoteResponse
    clock.now = EARLIER
    const patched = (await send(ctx, 'PATCH', `/notes/${made.id}`, { body: 'Two' })) as NoteResponse
    expect(at(patched)).toBeGreaterThan(at(made))
    const named = (await send(ctx, 'PATCH', `/notes/${made.id}`, { title: 'T' })) as NoteResponse
    expect(at(named)).toBeGreaterThan(at(patched))
    const day = (await send(ctx, 'PUT', '/notes/days/2026-10-22', { body: 'a' })) as {
      note: NoteResponse
    }
    const more = (await send(ctx, 'PUT', '/notes/days/2026-10-22', { body: 'ab' })) as {
      note: NoteResponse
    }
    expect(at(more.note)).toBeGreaterThan(at(day.note))
  })

  it('stays when its meeting goes from under it: nobody wrote in it', async () => {
    const { ctx, clock } = await setup()
    const { meetingId } = await createMeeting(ctx)
    const made = (await send(ctx, 'POST', '/notes', {
      body: 'One',
      anchor: { type: 'meeting', id: meetingId },
    })) as NoteResponse
    clock.now = EARLIER
    const gone = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/meetings/${meetingId}`,
      headers: ctx.authed,
    })
    expect(gone.statusCode, gone.body).toBeLessThan(300)
    const after = await read(ctx, made.id)
    expect(after.anchor).toBeNull()
    expect(at(after)).toBe(at(made))
  })

  it('is latest on what is stored after forty writes at once', async () => {
    const { ctx } = await setup()
    const made = (await send(ctx, 'POST', '/notes', { body: 'start' })) as NoteResponse
    const answers = (await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        send(ctx, 'PATCH', `/notes/${made.id}`, { body: `words ${i}` }),
      ),
    )) as NoteResponse[]
    expect(new Set(answers.map(at)).size).toBe(40)
    const last = answers.reduce((a, b) => (at(b) > at(a) ? b : a))
    expect(await read(ctx, made.id)).toMatchObject({ body: last.body, updatedAt: last.updatedAt })
  })
})
