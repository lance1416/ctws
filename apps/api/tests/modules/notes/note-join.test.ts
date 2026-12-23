import { NOTE_EXISTS, type NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A meeting occurrence and a day have one note each. A page that knows of none, and finds that
 * there is one, joins its words to it; one that is leaving will not be there to, so says so, and
 * the server adds them under it: once.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const DAY = '2026-10-19'
const FIRST = `${DAY}T09:00`
const MINE = '6f1c1a52-58a4-4a53-9d2e-0b7c4f3a9e10'
const THEIRS = '7a2d3b63-69b5-4b64-8e3f-1c8d5a4b0f21'
const THIRD = '8b3e4c74-70c6-4c75-9f40-2d9e6b5c1032'

type Sent = { id?: string; body: string }
type How = { leaving?: boolean; save?: string }

const headers = (ctx: Harness, { leaving, save }: How) => ({
  ...ctx.authed,
  ...(leaving ? { 'x-ctws-leaving': '1' } : {}),
  ...(save ? { 'x-ctws-save': save } : {}),
})

type Answer = { statusCode: number; body: string; json: () => unknown }

/** A place with one note: how a page writes there first, and reads what is there. */
type Place = {
  name: string
  make: (ctx: Harness) => Promise<{
    first: (sent: Sent, how?: How) => Promise<Answer>
    notes: () => Promise<NoteResponse[]>
  }>
}

const PLACES: Place[] = [
  {
    name: 'a meeting occurrence',
    make: async (ctx) => {
      const { meetingId } = await createMeeting(ctx, { title: 'Sync', startsLocal: FIRST })
      return {
        first: async (sent, how = {}) =>
          ctx.app.inject({
            method: 'POST',
            url: '/api/v1/notes',
            headers: headers(ctx, how),
            payload: {
              ...sent,
              anchor: { type: 'meeting', id: meetingId, occurrenceId: FIRST },
            },
          }),
        notes: async () =>
          (
            await ctx.app.inject({
              url: `/api/v1/notes?anchor=meeting:${meetingId}`,
              headers: ctx.authed,
            })
          ).json<{ notes: NoteResponse[] }>().notes,
      }
    },
  },
  {
    name: 'a day',
    make: async (ctx) => ({
      first: async (sent, how = {}) =>
        ctx.app.inject({
          method: 'PUT',
          url: `/api/v1/notes/days/${DAY}`,
          headers: headers(ctx, how),
          payload: sent,
        }),
      notes: async () => {
        const { note } = (
          await ctx.app.inject({ url: `/api/v1/notes/days/${DAY}`, headers: ctx.authed })
        ).json<{ note: NoteResponse | null }>()
        return note ? [note] : []
      },
    }),
  },
]

describe.each(PLACES)('a first write of $name that has a note', (place) => {
  async function setup(theirs = 'Theirs') {
    const ctx = await setupWith(cleanups)
    const at = await place.make(ctx)
    const made = await at.first({ id: THEIRS, body: theirs })
    expect(made.statusCode, made.body).toBeLessThan(300)
    const bodies = async () => (await at.notes()).map((n) => n.body)
    const patch = async (body: string) => {
      const [{ id }] = (await at.notes()) as [NoteResponse]
      const res = await ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/notes/${id}`,
        headers: ctx.authed,
        payload: { body },
      })
      expect(res.statusCode, res.body).toBe(200)
    }
    const join = async (body: string, id = MINE) => {
      const res = await at.first({ id, body }, { leaving: true })
      expect(res.statusCode, res.body).toBe(200)
      return res
    }
    return { ctx, ...at, bodies, patch, join }
  }

  it('is refused with that note, and writes nothing', async () => {
    const { first, bodies } = await setup()
    for (const body of ['Mine', '']) {
      const res = await first({ id: MINE, body })
      expect(res.statusCode, res.body).toBe(409)
      expect(res.json()).toMatchObject({ type: NOTE_EXISTS, note: { body: 'Theirs' } })
    }
    expect(await bodies()).toEqual(['Theirs'])
  })

  it('from a page that leaves adds its words under, after a blank line', async () => {
    const { join, bodies } = await setup('Theirs\n')
    const res = await join('Mine\nmore')
    const joined = 'Theirs\n\nMine\nmore'
    expect(JSON.stringify(res.json())).toContain(JSON.stringify(joined))
    expect(await bodies()).toEqual([joined])
  })

  it('adds them once, sent again as it was, saying it leaves or not', async () => {
    const { join, first, patch, bodies } = await setup()
    await join('Mine')
    await join('Mine')
    expect((await first({ id: MINE, body: 'Mine' })).statusCode).toBe(200)
    expect(await bodies()).toEqual(['Theirs\n\nMine'])
    // Not after others have written on, either.
    await patch('Theirs\n\nMine\n\nand on')
    await join('Mine')
    expect(await bodies()).toEqual(['Theirs\n\nMine\n\nand on'])
  })

  it('takes later words of the same id in the place of those it added', async () => {
    const { join, first, bodies } = await setup()
    await join('Mine')
    await join('Mine and more')
    expect(await bodies()).toEqual(['Theirs\n\nMine and more'])
    expect((await first({ id: MINE, body: 'Mine, all of it' })).statusCode).toBe(200)
    expect(await bodies()).toEqual(['Theirs\n\nMine, all of it'])
    await join('')
    expect(await bodies()).toEqual(['Theirs'])
  })

  it('adds later words under, where those it added have been written over', async () => {
    const { join, patch, bodies } = await setup()
    await join('Mine')
    await patch('Rewritten')
    await join('Mine and more')
    expect(await bodies()).toEqual(['Rewritten\n\nMine and more'])
  })

  it('adds nothing that is already its end, nor blank words', async () => {
    const { join, bodies } = await setup('Theirs\r\n\r\nShip it\r\n')
    await join('Ship it', MINE)
    await join('  \n', THIRD)
    expect(await bodies()).toEqual(['Theirs\r\n\r\nShip it\r\n'])
  })

  it('adds words that only end as it ends', async () => {
    const { join, bodies } = await setup('Ship on Friday')
    await join('Friday')
    expect(await bodies()).toEqual(['Ship on Friday\n\nFriday'])
  })

  it('keeps each of those that meet, once', async () => {
    const { join, bodies } = await setup()
    await Promise.all([join('Mine'), join('Third', THIRD), join('Mine'), join('Third', THIRD)])
    const [body] = await bodies()
    expect(body!.split('\n\n').sort()).toEqual(['Mine', 'Theirs', 'Third'])
  })

  it('never adds under words that a save meeting it has replaced', async () => {
    const { join, patch, bodies } = await setup()
    await Promise.all([patch('Theirs, on'), join('Mine')])
    const [body] = await bodies()
    // The save may come after, from a page that had not read the words added: it has the last say.
    expect(['Theirs, on\n\nMine', 'Theirs, on']).toContain(body)
  })

  it('writes nothing for one that its own later save has passed', async () => {
    const { first, bodies } = await setup()
    const save = (n: number) => `editor-two-0002:${n}`
    await first({ id: MINE, body: 'Mine, later' }, { leaving: true, save: save(2) })
    await first({ id: MINE, body: 'Mine' }, { save: save(1) })
    expect(await bodies()).toEqual(['Theirs\n\nMine, later'])
  })
})

describe('the first words of a day', () => {
  async function setup() {
    const ctx = await setupWith(cleanups)
    const put = async (payload: Sent) => {
      const res = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/notes/days/${DAY}`,
        headers: ctx.authed,
        payload,
      })
      return { status: res.statusCode, note: res.json<{ note: NoteResponse | null }>().note }
    }
    return { put }
  }

  it('make the note under their id, and are that note when sent again', async () => {
    const { put } = await setup()
    expect((await put({ id: MINE, body: 'One' })).note).toMatchObject({ id: MINE, body: 'One' })
    expect((await put({ id: MINE, body: 'One two' })).note).toMatchObject({
      id: MINE,
      body: 'One two',
    })
    expect((await put({ id: MINE, body: '' })).note).toBeNull()
  })

  it('make it again where it has been emptied since, though by the same id', async () => {
    const { put } = await setup()
    await put({ id: MINE, body: 'One' })
    await put({ body: '' })
    const again = await put({ id: MINE, body: 'Two' })
    expect(again.status).toBe(200)
    expect(again.note).toMatchObject({ body: 'Two' })
  })

  it('that are blank make nothing', async () => {
    const { put } = await setup()
    expect(await put({ id: MINE, body: ' ' })).toEqual({ status: 200, note: null })
  })

  it('name no note where the page has read one: it saves as before', async () => {
    const { put } = await setup()
    await put({ id: THEIRS, body: 'Theirs' })
    expect((await put({ body: 'Rewritten' })).note).toMatchObject({
      id: THEIRS,
      body: 'Rewritten',
    })
  })
})
