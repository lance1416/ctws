import type { NoteResponse } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A meeting occurrence and a day have one note each. A page that knows of none sends its words
 * under an id of its own, until it is answered: they are put in the note there is, once, and
 * nothing that others wrote there is taken away.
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

type Sent = { id?: string; body: string; from?: object[] }
type How = { save?: string }

const headers = (ctx: Harness, { save }: How) => ({
  ...ctx.authed,
  ...(save ? { 'x-ctws-save': save } : {}),
})

type Answer = { statusCode: number; body: string; json: () => unknown }

/**
 * A page as the web writes its first words: one editor for an id, its number one more each time,
 * and what it sent before told as having had no answer.
 */
function pages() {
  const sent = new Map<string, string[]>()
  return (id: string, body: string): [Sent, How] => {
    const before = sent.get(id) ?? []
    sent.set(id, [...before, body])
    const from = [
      { save: null, ...textChange('', body) },
      ...before.map((text, n) => ({ save: n + 1, ...textChange(text, body) })),
    ]
    return [
      { id, body, ...(before.length > 0 && { from }) },
      { save: `editor-${id.slice(0, 8)}:${before.length + 1}` },
    ]
  }
}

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
    const page = pages()
    const made = await at.first(...page(THEIRS, theirs))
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
      const res = await at.first(...page(id, body))
      expect(res.statusCode, res.body).toBe(200)
      return res
    }
    return { ctx, ...at, bodies, patch, join }
  }

  it('adds its words under, after a blank line', async () => {
    const { join, bodies } = await setup('Theirs\n')
    const res = await join('Mine\nmore')
    const joined = 'Theirs\n\nMine\nmore'
    expect(JSON.stringify(res.json())).toContain(JSON.stringify(joined))
    expect(await bodies()).toEqual([joined])
  })

  it('adds them once, sent again as it was', async () => {
    const { join, patch, bodies } = await setup()
    await join('Mine')
    await join('Mine')
    expect(await bodies()).toEqual(['Theirs\n\nMine'])
    // Not after others have written on, either.
    await patch('Theirs\n\nMine\n\nand on')
    await join('Mine')
    expect(await bodies()).toEqual(['Theirs\n\nMine\n\nand on'])
    // Nor are theirs taken away by later ones.
    await join('Mine and more')
    expect(await bodies()).toEqual(['Theirs\n\nMine and more\n\nand on'])
  })

  it('takes nothing of others from the note it made itself, sent again', async () => {
    const { join, bodies, patch } = await setup()
    await join('Mine')
    await join('Theirs', THEIRS)
    expect(await bodies()).toEqual(['Theirs\n\nMine'])
    await join('Theirs, and on', THEIRS)
    expect(await bodies()).toEqual(['Theirs, and on\n\nMine'])
    await patch('Theirs, by another\n\nMine')
    await join('Theirs, at last', THEIRS)
    expect(await bodies()).toEqual(['Theirs, at last by another\n\nMine'])
    await join('', THEIRS)
    expect(await bodies()).toEqual([' by another\n\nMine'])
  })
  it('takes later words of the same id in the place of those it added', async () => {
    const { join, bodies } = await setup()
    await join('Mine')
    await join('Mine and more')
    expect(await bodies()).toEqual(['Theirs\n\nMine and more'])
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

  // In another's note only its own part, whole where it stands, is this page's to change.
  it.each([
    [
      'the other wrote like words into its part',
      'Call the bank',
      'Call the plumber',
      'Call the bank\n\nCall the plumber today',
      'Call Ann',
      'Call the bank\n\nCall the plumber today\n\nCall Ann',
    ],
    [
      'it has emptied its page, and the other wrote into its part',
      'Call the bank',
      'Call the plumber',
      'Call the bank\n\nCall the good plumber',
      '',
      'Call the bank\n\nCall the good plumber',
    ],
    // Its words were there already, so none of the note is its own.
    [
      'its words were a line of the other’s',
      'Milk\nBread',
      'Milk',
      'Milk\nBread',
      'Milk and eggs',
      'Milk\nBread\n\nMilk and eggs',
    ],
  ])('leaves the other’s words alone where %s', async (_, theirs, sent, then, next, want) => {
    const { join, patch, bodies } = await setup(theirs)
    await join(sent)
    if (then !== theirs) await patch(then)
    await join(next)
    expect(await bodies()).toEqual([want])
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
    await first({ id: MINE, body: 'Mine, later' }, { save: save(2) })
    await first({ id: MINE, body: 'Mine' }, { save: save(1) })
    expect(await bodies()).toEqual(['Theirs\n\nMine, later'])
  })
})

describe('the first words of a day', () => {
  async function setup() {
    const ctx = await setupWith(cleanups)
    const page = pages()
    const put = async ({ id, body }: Sent) => {
      const [payload, how] = id ? page(id, body) : [{ body }, {}]
      const res = await ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/notes/days/${DAY}`,
        headers: headers(ctx, how),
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
