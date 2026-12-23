import { idFrom, noteId, type NoteResponse } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import {
  NEW_NOTE,
  NOTE_MOST,
  overBy,
  type NoteDraft,
  NoteDrafts,
  type NoteHost,
  RETRY_AFTER_MS,
  SAVE_AFTER_MS,
  type Send,
  savingWords,
} from './noteDrafts'

const A = idFrom(noteId, '0199f0d6-0000-7000-8000-00000000000a')
const B = idFrom(noteId, '0199f0d6-0000-7000-8000-00000000000b')
const C = idFrom(noteId, '0199f0d6-0000-7000-8000-00000000000c')
const REFUSED = new Error('Too long')
const DOWN = new Error('No answer')
const GONE = new Error('Note not found')
/** A create refused: the place has this note already. */
class There extends Error {
  constructor(readonly note: NoteResponse) {
    super('Already has a note')
  }
}

/** As the list has it: `tick` is when it was last changed. */
const noteOf = (id: typeof A, body: string, title: string | null = null, tick = 0) =>
  ({
    id,
    title,
    body,
    updatedAt: `2026-09-10T08:00:${String(tick).padStart(2, '0')}Z`,
  }) as NoteResponse

type Asked = {
  account?: string | undefined
  id: string | null
  sent: { title?: string | null; body?: string }
  keepalive: boolean
  /** Which editor sent it, and its number there. */
  save: string | undefined
  leaving: boolean
  /** Called back by the page before it was answered. */
  isAborted: () => boolean
  /** Lets the server answer: with the note, one of its own saying, or with a failure. */
  answer: (with_?: Error | NoteResponse) => Promise<void>
}

/** A server that answers when told to, and a clock moved by hand. */
function setUp() {
  const asked: Asked[] = []
  const said: { error: unknown; retry: () => void }[] = []
  const saved: string[] = []
  const timers = new Set<{ at: number; run: () => void }>()
  let now = 0
  /** `most`: the letters that can outlive the page. */
  const line = { off: false, most: Infinity }
  let tick = 1
  const kept = new Map<string, NoteResponse>()
  const ask = (id: typeof A | null, sent: Asked['sent'], how: Send) =>
    new Promise<NoteResponse>((resolve, reject) => {
      const { keepalive, leaving, signal, account, save } = how
      asked.push({
        id,
        sent,
        keepalive,
        account,
        save,
        leaving,
        isAborted: () => signal.aborted,
        answer: async (outcome) => {
          if (outcome instanceof Error) reject(outcome)
          else if (outcome) resolve(outcome)
          else {
            const to = id ?? A
            const was = kept.get(to)
            const note = noteOf(
              to,
              sent.body ?? was?.body ?? '',
              sent.title === undefined ? (was?.title ?? null) : sent.title,
              tick++,
            )
            kept.set(to, note)
            resolve(note)
          }
          await new Promise((r) => setImmediate(r))
        },
      })
    })
  const drafts = new NoteDrafts({
    patch: ask,
    make: (create) => create(),
    isRefusal: (e) => e === REFUSED || e === GONE || e instanceof There,
    isMissing: (e) => e === GONE,
    madeElsewhere: (e) => (e instanceof There ? e.note : null),
    isOffline: () => line.off,
    outlives: (changes) => changes.reduce((n, c) => n + (c.body ?? '').length, 0) <= line.most,
    mayHaveLanded: (e, offline) => e === DOWN && !offline,
    failed: (error, retry) => said.push({ error, retry }),
    after: (ms, run) => {
      const timer = { at: now + ms, run }
      timers.add(timer)
      return () => void timers.delete(timer)
    },
  })
  const wait = (ms: number) => {
    now += ms
    for (const t of [...timers]) if (t.at <= now && timers.delete(t)) t.run()
  }
  const host: NoteHost = {
    create: (first, how) => ask(null, first, how),
    saved: (note) => saved.push(note.body),
  }
  const open = (note: NoteResponse | null, key = NEW_NOTE) => {
    const d = drafts.take(note, key, host)
    drafts.opened(d)
    return d
  }
  const type = (d: NoteDraft, body: string) => {
    drafts.write(d, { body })
    wait(SAVE_AFTER_MS)
  }
  return { drafts, asked, said, saved, wait, host, open, type, line, server: kept }
}

const bodies = (asked: Asked[]) => asked.map((a) => a.sent.body)

/** The id a create said the note is to have. */
const madeAs = (a: Asked) => (a.sent as { id?: string }).id

describe('a note being written', () => {
  it('that is no note is saved by its own host, one save at a time', async () => {
    const { drafts, asked, wait } = setUp()
    const sent: { change: unknown; answer: (body: string) => void }[] = []
    const saved: string[] = []
    const d = drafts.take(noteOf(A, 'One'), 'task:1', {
      patch: (change) =>
        new Promise((resolve) =>
          sent.push({ change, answer: (body) => resolve(noteOf(A, body, null, 5)) }),
        ),
      saved: (written) => saved.push(written.body),
    })
    drafts.opened(d)
    drafts.write(d, { body: 'Two' })
    wait(SAVE_AFTER_MS)
    drafts.write(d, { body: '' })
    wait(SAVE_AFTER_MS)
    expect(sent.map((s) => s.change)).toEqual([{ body: 'Two' }])
    sent[0]!.answer('Two')
    await new Promise((r) => setImmediate(r))
    expect(sent.map((s) => s.change)).toEqual([{ body: 'Two' }, { body: '' }])
    expect([saved, asked]).toEqual([['Two'], []])
  })

  it('takes what was changed elsewhere, but not over words being written nor from an older read', () => {
    const { drafts, open } = setUp()
    const d = open(noteOf(A, 'One', null, 2))
    drafts.reread(d, noteOf(A, 'Older', null, 1))
    expect(d.state.text.body).toBe('One')
    drafts.reread(d, noteOf(A, 'Theirs', null, 3))
    expect([d.state.text.body, savingWords(d.state)]).toEqual(['Theirs', 'Saved'])
    drafts.write(d, { body: 'Mine' })
    drafts.reread(d, noteOf(A, 'Theirs too', null, 4))
    expect(d.state.text.body).toBe('Mine')
  })

  it('is saved once the words rest, and says Saved only when the server has them', async () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, 'One'))
    expect(savingWords(d.state)).toBe('Saved')
    drafts.write(d, { body: 'One t' })
    wait(SAVE_AFTER_MS - 1)
    drafts.write(d, { body: 'One two' })
    wait(SAVE_AFTER_MS - 1)
    expect(asked).toEqual([])
    expect(savingWords(d.state)).toBe('Saving…')
    wait(1)
    expect(bodies(asked)).toEqual(['One two'])
    drafts.write(d, { body: 'One two three' })
    await asked[0]!.answer()
    expect(savingWords(d.state)).toBe('Saving…')
    wait(SAVE_AFTER_MS)
    await asked[1]!.answer()
    expect(savingWords(d.state)).toBe('Saved')
  })

  it('has one request on its way at a time, then the latest words', async () => {
    const { asked, open, type } = setUp()
    const d = open(noteOf(A, ''))
    type(d, 'One')
    type(d, 'One two')
    type(d, 'One two three')
    expect(bodies(asked)).toEqual(['One'])
    await asked[0]!.answer()
    expect(bodies(asked)).toEqual(['One', 'One two three'])
    await asked[1]!.answer()
    expect(asked).toHaveLength(2)
  })

  it('takes back words whose save is on its way', async () => {
    const { asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'OneXY')
    type(d, 'One')
    await asked[0]!.answer()
    expect(bodies(asked)).toEqual(['OneXY', 'One'])
  })

  it('sends only what changed, and a space at a title’s end is no change', async () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    drafts.write(d, { title: 'Prep ' })
    wait(SAVE_AFTER_MS)
    expect(asked).toEqual([])
    drafts.write(d, { title: 'Prep list ' })
    wait(SAVE_AFTER_MS)
    expect(asked[0]!.sent).toEqual({ title: 'Prep list' })
    await asked[0]!.answer()
    expect(asked).toHaveLength(1)
    expect(d.state.text.title).toBe('Prep list ')
  })

  it('takes the same words with other line ends as no change', () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, 'One\r\nTwo\rThree', 'Prep'))
    drafts.write(d, { body: 'One\nTwo\nThree' })
    wait(SAVE_AFTER_MS)
    drafts.write(d, { title: 'Plan' })
    wait(SAVE_AFTER_MS)
    expect(asked.map((a) => a.sent)).toEqual([{ title: 'Plan' }])
  })

  it('takes a name given elsewhere, but not over one being written', () => {
    const { drafts, open } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    drafts.reread(d, noteOf(A, 'One', 'Plan', 1))
    expect(d.state.text.title).toBe('Plan')
    drafts.write(d, { title: 'Mine' })
    drafts.reread(d, noteOf(A, 'One', 'Theirs', 2))
    expect(d.state.text.title).toBe('Mine')
  })
})

describe('a text changed elsewhere, read while its save is on the way', () => {
  it('is taken when the request ends, and the next words go on from it', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'Mine')
    // Theirs landed after ours, and was read before our answer came.
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    expect(d.state.text.body).toBe('Mine')
    await asked[0]!.answer()
    expect([d.state.text.body, savingWords(d.state)]).toEqual(['Theirs', 'Saved'])
    expect(asked).toHaveLength(1)
  })

  it('is not taken when ours landed after it', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'Mine')
    drafts.reread(d, noteOf(A, 'Theirs', null, 0))
    await asked[0]!.answer()
    expect(d.state.text.body).toBe('Mine')
  })

  it('is the latest read of them, whichever came last', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'Mine')
    drafts.reread(d, noteOf(A, 'Theirs, later', null, 31))
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    await asked[0]!.answer()
    expect(d.state.text.body).toBe('Theirs, later')
  })

  it('does not go over words written since, nor over those that could not be saved', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'Mine')
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    drafts.write(d, { body: 'Mine, more' })
    await asked[0]!.answer()
    expect(d.state.text.body).toBe('Mine, more')
    drafts.flush(d)
    drafts.reread(d, noteOf(A, 'Theirs too', null, 40))
    await asked[1]!.answer(DOWN)
    expect(d.state.text.body).toBe('Mine, more')
  })
})

describe('a note renamed elsewhere while its save is on the way', () => {
  it('takes the name when the request ends, and never writes the old one back', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    type(d, 'One two')
    // The rename lands after the save: later than its answer.
    drafts.reread(d, noteOf(A, 'One two', 'Plan', 30))
    expect(d.state.text.title).toBe('Prep')
    await asked[0]!.answer()
    expect(d.state.text).toEqual({ title: 'Plan', body: 'One two' })
    type(d, 'One two three')
    expect(asked[1]!.sent).toEqual({ body: 'One two three' })
  })

  it('takes the name the answer itself brings, the rename landing first', async () => {
    const { asked, open, type, server } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    type(d, 'One two')
    server.set(A, noteOf(A, 'One', 'Plan'))
    await asked[0]!.answer()
    expect(d.state.text.title).toBe('Plan')
    expect(asked).toHaveLength(1)
  })

  it('takes it when the request fails too', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    type(d, 'One two')
    drafts.reread(d, noteOf(A, 'One', 'Plan', 30))
    await asked[0]!.answer(DOWN)
    expect(d.state.text.title).toBe('Plan')
    drafts.flush(d)
    expect(asked[1]!.sent).toEqual({ body: 'One two' })
  })

  it('keeps a title being written over it, and sends that', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    type(d, 'One two')
    drafts.write(d, { title: 'Mine' })
    drafts.reread(d, noteOf(A, 'One two', 'Plan', 30))
    await asked[0]!.answer()
    expect(d.state.text.title).toBe('Mine')
    // Written back to the old name, it is still not the server's.
    drafts.write(d, { title: 'Prep' })
    wait(SAVE_AFTER_MS)
    expect(asked[1]!.sent).toEqual({ title: 'Prep' })
  })
})

describe('a note left', () => {
  it('before its words rest is saved at once', () => {
    const { drafts, asked, open } = setUp()
    const d = open(noteOf(A, ''))
    drafts.write(d, { body: 'One' })
    drafts.closed(d)
    expect(bodies(asked)).toEqual(['One'])
  })

  it('keeps its words when the save fails, says so, and Retry sends them', async () => {
    const { drafts, asked, said, open, type } = setUp()
    const d = open(noteOf(A, ''))
    type(d, 'One')
    drafts.closed(d)
    await asked[0]!.answer(DOWN)
    expect(said.map((s) => s.error)).toEqual([DOWN])
    expect(open(noteOf(A, '')).state.text.body).toBe('One')
    said[0]!.retry()
    expect(bodies(asked)).toEqual(['One', 'One'])
  })

  it('opens again with its latest words, whatever the list says, and in the same order', async () => {
    const { drafts, asked, open, type } = setUp()
    const first = open(noteOf(A, 'base'))
    type(first, 'base one')
    drafts.closed(first)
    const again = open(noteOf(A, 'base'))
    expect(again.state.text.body).toBe('base one')
    expect(savingWords(again.state)).toBe('Saving…')
    type(again, 'base one x')
    await asked[0]!.answer()
    expect(bodies(asked)).toEqual(['base one', 'base one x'])
  })

  it('opens from the last answer when the list was read before it', async () => {
    const { drafts, asked, open, type } = setUp()
    const first = open(noteOf(A, 'base'))
    type(first, 'base one')
    drafts.closed(first)
    await asked[0]!.answer()
    expect(drafts.find(A, NEW_NOTE)).toBeNull()
    expect(open(noteOf(A, 'base')).state.text.body).toBe('base one')
    expect(open(noteOf(A, 'theirs', null, 30)).state.text.body).toBe('theirs')
  })
})

describe('a save that failed', () => {
  it('is tried again by itself, without a second word, until it lands', async () => {
    const { drafts, asked, said, wait, open, type } = setUp()
    const d = open(noteOf(A, ''))
    type(d, 'One')
    drafts.closed(d)
    await asked[0]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    await asked[1]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    await asked[2]!.answer()
    wait(RETRY_AFTER_MS)
    expect(bodies(asked)).toEqual(['One', 'One', 'One'])
    expect(said).toHaveLength(1)
    expect(d.state.error).toBeNull()
  })

  it('goes again when the connection is back', async () => {
    const { drafts, asked, open, type } = setUp()
    type(open(noteOf(A, '')), 'One')
    await asked[0]!.answer(DOWN)
    drafts.retry()
    expect(bodies(asked)).toEqual(['One', 'One'])
  })

  it('just before its editor goes is sent again as it goes, and said if that fails too', async () => {
    const { drafts, asked, said, server, open, type } = setUp()
    for (const [id, second] of [
      [A, undefined],
      [B, DOWN],
    ] as const) {
      const d = open(noteOf(id, ''))
      type(d, 'One')
      await asked.at(-1)!.answer(DOWN)
      expect(said).toEqual([])
      drafts.closed(d)
      await asked.at(-1)!.answer(second)
    }
    expect(asked.map((a) => a.id)).toEqual([A, A, B, B])
    expect(server.get(A)?.body).toBe('One')
    expect(said.map((s) => s.error)).toEqual([DOWN])
  })

  it('that was refused is not sent again as it is, but says why when it is left', async () => {
    const { drafts, asked, said, wait, open, type } = setUp()
    const d = open(noteOf(A, ''))
    type(d, 'Too much')
    await asked[0]!.answer(REFUSED)
    expect(d.state.error).toBe(REFUSED)
    wait(RETRY_AFTER_MS)
    drafts.retry()
    drafts.leave()
    drafts.leave()
    drafts.closed(d)
    expect(asked).toHaveLength(1)
    // Not said once and gone: it stands until something is done about it.
    expect(said).toEqual([])
    expect(drafts.standing()).toBe(d)
    type(open(noteOf(A, '')), 'Less')
    expect(bodies(asked)).toEqual(['Too much', 'Less'])
  })
})

describe('a new note', () => {
  it('is made once, its later words sent to what was made', async () => {
    const { asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    type(d, 'One two')
    expect(asked).toHaveLength(1)
    await asked[0]!.answer()
    expect(asked.map((a) => a.id)).toEqual([null, A])
    expect(d.state.id).toBe(A)
  })

  it('left blank is not made', () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(null)
    drafts.write(d, { body: 'a' })
    drafts.write(d, { body: ' ' })
    wait(SAVE_AFTER_MS)
    drafts.closed(d)
    expect(asked).toEqual([])
  })

  it('beside one still being made is another', () => {
    const { drafts, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    drafts.closed(d)
    expect(open(null).state.text.body).toBe('')
  })

  it('that could not be made is what New note opens', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    drafts.closed(d)
    await asked[0]!.answer(REFUSED)
    expect(open(null)).toBe(d)
  })

  it('in a place of its own is one note, however often it is opened', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null, 'weekly@monday')
    type(d, 'One')
    drafts.closed(d)
    const again = open(null, 'weekly@monday')
    type(again, 'One two')
    await asked[0]!.answer()
    expect(asked.map((a) => [a.id, a.sent.body])).toEqual([
      [null, 'One'],
      [A, 'One two'],
    ])
  })
})

describe('a new note that may have been made, its answer lost', () => {
  /** One written, and its answer lost. */
  async function lost() {
    const all = setUp()
    all.drafts.signedIn('mira')
    const d = all.open(null)
    all.type(d, 'One')
    await all.asked[0]!.answer(DOWN)
    return { ...all, d }
  }

  it('goes again by itself until it lands: by its id it is one note', async () => {
    const { asked, wait, d } = await lost()
    wait(RETRY_AFTER_MS)
    await asked[1]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    await asked[2]!.answer()
    expect(asked.map((a) => [a.id, madeAs(a)])).toEqual(asked.map(() => [null, d.newId]))
    expect([d.state.error, savingWords(d.state)]).toEqual([null, 'Saved'])
  })

  it('goes at once when it is left, the page goes or the connection is back', async () => {
    for (const how of ['closed', 'left', 'online'] as const) {
      const { drafts, asked, d } = await lost()
      if (how === 'closed') drafts.closed(d)
      else if (how === 'left') drafts.leave()
      else drafts.retry()
      expect(bodies(asked)).toEqual(['One', 'One'])
    }
  })

  it('emptied since, is emptied on the server too', async () => {
    const { drafts, asked, d } = await lost()
    drafts.write(d, { body: '' })
    expect(drafts.hasUnsaved()).toBe(true)
    drafts.closed(d)
    // To the note it may have made, and no create: that would make a blank one.
    expect(asked[1]).toMatchObject({ id: d.newId, sent: { body: '' }, keepalive: true })
    await asked[1]!.answer()
    expect([drafts.hasUnsaved(), drafts.standing()]).toEqual([false, null])
  })

  it('emptied since, and never made, is done with', async () => {
    const { drafts, asked, wait, type, d } = await lost()
    type(d, '')
    await asked[1]!.answer(GONE)
    wait(RETRY_AFTER_MS)
    expect([d.state.id, d.state.error, drafts.hasUnsaved()]).toEqual([null, null, false])
    expect(asked).toHaveLength(2)
    type(d, 'Two')
    expect(asked[2]).toMatchObject({ id: null, sent: { id: d.newId, body: 'Two' } })
  })
})

describe('the id a new note is made with', () => {
  it('is the same in each try to make it, and another’s is another', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    await asked[0]!.answer(DOWN)
    type(d, 'One two')
    await asked[1]!.answer(DOWN)
    drafts.flush(d, { again: true })
    type(open(null), 'Other')
    expect(asked.map(madeAs)).toEqual([
      d.newId,
      d.newId,
      d.newId,
      expect.not.stringMatching(d.newId),
    ])
    expect(asked[3]!.sent).toMatchObject({ body: 'Other' })
  })

  it('lets a note still being made go again with the latest words as the page goes', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    drafts.leave()
    expect(asked.map((a) => [a.id, madeAs(a), a.sent.body, a.keepalive, a.isAborted()])).toEqual([
      [null, d.newId, 'One', true, true],
      [null, d.newId, 'One two', true, false],
    ])
  })

  it('finds its note by it, whatever words it has by then', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null, 'weekly@monday')
    type(d, 'One')
    await asked[0]!.answer(DOWN)
    drafts.write(d, { body: 'One two' })
    drafts.reread(d, noteOf(d.newId, 'One, and a word of theirs'))
    expect(d.state.id).toBe(d.newId)
  })

  it('is let go of with the note, though its answer never came', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    drafts.closed(d)
    await asked[0]!.answer(DOWN)
    drafts.deleted(d.newId)
    drafts.flush(d, { again: true })
    wait(RETRY_AFTER_MS)
    expect(asked).toHaveLength(1)
    expect(drafts.standing()).toBeNull()
  })
})

describe('the notice that stands', () => {
  it('is only for a note no editor shows, that will not be sent by itself', async () => {
    const { drafts, asked, open, type } = setUp()
    const seen: unknown[] = []
    drafts.subscribe(() => seen.push(drafts.standing()))
    const made = open(noteOf(B, ''))
    type(made, 'Two')
    drafts.closed(made)
    await asked[0]!.answer(DOWN)
    // This one goes again by itself.
    expect(seen.every((d) => d === null)).toBe(true)
    const d = open(null)
    type(d, 'One')
    await asked[1]!.answer(REFUSED)
    expect(drafts.standing()).toBeNull()
    drafts.closed(d)
    expect(drafts.standing()).toBe(d)
    drafts.opened(d)
    expect(drafts.standing()).toBeNull()
  })

  it('goes when dismissed, its words kept, and comes back when it is left again', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    drafts.closed(d)
    await asked[0]!.answer(REFUSED)
    drafts.dismiss(d)
    expect(drafts.standing()).toBeNull()
    expect(open(null)).toBe(d)
    drafts.closed(d)
    expect(drafts.standing()).toBe(d)
  })

  it('is not shown to someone else, nor with nobody signed in', async () => {
    const { drafts, asked, open, type } = setUp()
    drafts.signedIn('mira')
    const d = open(null)
    type(d, 'One')
    drafts.closed(d)
    await asked[0]!.answer(REFUSED)
    drafts.signedOut()
    expect(drafts.standing()).toBeNull()
    drafts.signedIn('noor')
    expect(drafts.standing()).toBeNull()
  })
})

describe('whether words would be lost with the page', () => {
  it('not while they wait to be saved, nor while that is on its way', async () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, 'One'))
    drafts.write(d, { body: 'One two' })
    expect(drafts.wouldLose()).toBe(false)
    wait(SAVE_AFTER_MS)
    expect(drafts.wouldLose()).toBe(false)
    await asked[0]!.answer()
    expect(drafts.wouldLose()).toBe(false)
  })

  it('once their save has failed, until one lands', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'One two')
    await asked[0]!.answer(DOWN)
    expect(drafts.wouldLose()).toBe(true)
    drafts.flush(d, { again: true })
    await asked[1]!.answer()
    expect(drafts.wouldLose()).toBe(false)
  })

  it('offline, as soon as they are written', () => {
    const { drafts, line, open } = setUp()
    const d = open(noteOf(A, 'One'))
    line.off = true
    expect(drafts.wouldLose()).toBe(false)
    drafts.write(d, { body: 'One two' })
    expect(drafts.wouldLose()).toBe(true)
    drafts.write(d, { body: 'One' })
    expect(drafts.wouldLose()).toBe(false)
  })

  it('not those of a deleted note, left and closed at the foot: no page has them', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'One two')
    await asked[0]!.answer(GONE)
    expect(drafts.wouldLose()).toBe(true)
    drafts.closed(d)
    expect(drafts.wouldLose()).toBe(true)
    drafts.dismiss(d)
    expect(drafts.wouldLose()).toBe(false)
  })
})

describe('a new note that was surely not made', () => {
  it('sent offline, goes by itself when the connection is back', async () => {
    const { drafts, asked, wait, open, type, line } = setUp()
    line.off = true
    type(open(null), 'One')
    await asked[0]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    await asked[1]!.answer(DOWN)
    line.off = false
    drafts.retry()
    expect(bodies(asked)).toEqual(['One', 'One', 'One'])
  })

  it('refused as the session had ended, goes when the same account is back', async () => {
    const { drafts, asked, open, type } = setUp()
    drafts.signedIn('mira')
    type(open(null), 'One')
    await asked[0]!.answer(REFUSED)
    drafts.signedOut()
    drafts.signedIn('mira')
    expect(asked).toHaveLength(2)
  })
})

describe('a page going', () => {
  it('sends every note, in requests that outlive it', () => {
    const { drafts, asked, open } = setUp()
    drafts.write(open(noteOf(A, '')), { body: 'One' })
    drafts.write(open(noteOf(B, '')), { body: 'Two' })
    drafts.leave()
    drafts.leave()
    expect(asked.map((a) => [a.id, a.sent.body, a.keepalive])).toEqual([
      [A, 'One', true],
      [B, 'Two', true],
    ])
  })

  it('sends the latest words beside a request that goes with it', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'base'))
    type(d, 'One')
    drafts.write(d, { body: 'base' })
    drafts.leave()
    expect(asked.map((a) => [a.sent.body, a.keepalive])).toEqual([
      ['One', false],
      ['base', true],
    ])
  })

  it('calls back the request on its way, so it cannot land over the latest words', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'base'))
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    drafts.leave()
    expect(asked.map((a) => a.isAborted())).toEqual([true, false])
    // The page stayed after all: the answer to the one called back changes nothing.
    await asked[0]!.answer(DOWN)
    expect([d.state.error, savingWords(d.state)]).toEqual([null, 'Saving…'])
    await asked[1]!.answer()
    expect(savingWords(d.state)).toBe('Saved')
    expect(asked).toHaveLength(2)
  })

  it('calls nothing back for words that could not outlive it', async () => {
    const { drafts, asked, wait, open, type, line } = setUp()
    const d = open(noteOf(A, 'base'))
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    line.most = 6
    drafts.leave()
    expect(asked.map((a) => [a.sent.body, a.isAborted()])).toEqual([['One', false]])
    // The page stayed after all: the latest words follow.
    await asked[0]!.answer()
    wait(SAVE_AFTER_MS)
    expect(bodies(asked)).toEqual(['One', 'One two'])
  })

  it('calls back only as many as can outlive it together, before any other is sent', () => {
    const { drafts, asked, open, line } = setUp()
    const c = open(noteOf(C, ''))
    drafts.write(c, { body: 'Six' })
    const a = open(noteOf(A, ''))
    const b = open(noteOf(B, ''))
    for (const d of [a, b]) {
      drafts.write(d, { body: 'One' })
      drafts.flush(d)
      drafts.write(d, { body: 'One two' })
    }
    line.most = 10
    drafts.leave()
    expect(asked.map((r) => [r.id, r.sent.body, r.isAborted()])).toEqual([
      [A, 'One', true],
      [B, 'One', false],
      [A, 'One two', false],
      [C, 'Six', false],
    ])
  })

  it('leaves alone a request that outlives it with the same words', () => {
    const { drafts, asked, open } = setUp()
    const d = open(noteOf(B, ''))
    drafts.write(d, { body: 'Two' })
    drafts.leave()
    const made = open(null)
    drafts.write(made, { body: 'One' })
    drafts.leave()
    drafts.leave()
    expect(asked.map((a) => [a.sent.body, a.isAborted()])).toEqual([
      ['Two', false],
      ['One', false],
    ])
  })

  it('hidden, sends a first write again to say so, and the latest words, each one time', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    // A page hidden may never be told that it goes.
    drafts.leave()
    drafts.leave()
    drafts.write(d, { body: 'One two' })
    drafts.leave()
    drafts.leave()
    expect(asked.map((a) => [madeAs(a), a.sent.body, a.leaving, a.isAborted()])).toEqual([
      [d.newId, 'One', false, true],
      [d.newId, 'One', true, true],
      [d.newId, 'One two', true, false],
    ])
  })

  it('hidden, sends the latest words of a note whose save is on its way, each one time', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'One two')
    drafts.write(d, { body: 'One two three' })
    drafts.leave()
    drafts.leave()
    expect(asked.map((a) => [a.sent.body, a.keepalive, a.isAborted()])).toEqual([
      ['One two', false, true],
      ['One two three', true, false],
    ])
    // Come back to, it has nothing more to send, whichever answers first.
    await asked[1]!.answer()
    await asked[0]!.answer()
    expect([asked.length, d.state.text.body, savingWords(d.state)]).toEqual([
      2,
      'One two three',
      'Saved',
    ])
  })
})

describe('deleting and signing out', () => {
  it('gives a deleted note no other draft, and takes nothing written in it', () => {
    const { drafts, asked, wait, host, open } = setUp()
    const note = noteOf(A, 'One')
    const d = open(note)
    drafts.write(d, { body: 'One two' })
    drafts.deleted(A)
    expect(drafts.current(d, note, NEW_NOTE, host)).toBe(d)
    drafts.write(d, { body: 'One two three' })
    drafts.closed(d)
    wait(SAVE_AFTER_MS)
    expect(asked).toEqual([])
  })

  it('takes nothing written in a deleted note that was all saved', () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, 'One'))
    drafts.deleted(A)
    drafts.write(d, { body: 'One two' })
    wait(SAVE_AFTER_MS)
    expect(asked).toEqual([])
  })

  it('gives an editor a fresh draft when its own was another account’s', () => {
    const { drafts, host, open } = setUp()
    drafts.signedIn('mira')
    const d = open(null)
    drafts.write(d, { body: 'Private' })
    expect(drafts.current(d, null, NEW_NOTE, host)).toBe(d)
    drafts.signedIn('noor')
    expect(drafts.current(d, null, NEW_NOTE, host).state.text.body).toBe('')
  })

  it('lets a deleted note go, its save still on the way', async () => {
    const { drafts, asked, said, saved, open, type } = setUp()
    const d = open(noteOf(A, ''))
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    drafts.deleted(A)
    drafts.closed(d)
    await asked[0]!.answer(DOWN)
    expect(asked).toHaveLength(1)
    expect([said, saved]).toEqual([[], []])
  })

  it('waits for the last words before it signs out', async () => {
    const { drafts, asked, open } = setUp()
    const d = open(noteOf(A, ''))
    drafts.write(d, { body: 'One' })
    let done = false
    const finished = drafts.finish(3000).then(() => (done = true))
    await Promise.resolve()
    expect([bodies(asked), done]).toEqual([['One'], false])
    await asked[0]!.answer()
    await finished
    expect(done).toBe(true)
  })

  it('waits for the words that follow a save on its way too', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, ''))
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    let done = false
    const finished = drafts.finish(3000).then(() => (done = true))
    await asked[0]!.answer()
    expect([bodies(asked), done]).toEqual([['One', 'One two'], false])
    await asked[1]!.answer()
    await finished
  })

  it('does not wait for ever, and says the words have not arrived', async () => {
    const { drafts, wait, open } = setUp()
    drafts.write(open(noteOf(A, '')), { body: 'One' })
    const finished = drafts.finish(3000)
    wait(3000)
    expect(await finished).toBe(false)
  })

  it('says whether the last words were saved', async () => {
    const { drafts, asked, open } = setUp()
    const d = open(noteOf(A, ''))
    drafts.write(d, { body: 'One' })
    const failed = drafts.finish(3000)
    await asked[0]!.answer(DOWN)
    expect(await failed).toBe(false)
    const saved = drafts.finish(3000)
    await asked[1]!.answer()
    expect(await saved).toBe(true)
  })

  it('names the account a note is made for', () => {
    const { drafts, asked, open, type } = setUp()
    drafts.signedIn('mira')
    type(open(null), 'One')
    expect(asked[0]!.account).toBe('mira')
  })

  it('sends nothing of one account as another', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    drafts.signedIn('mira')
    const d = open(null)
    type(d, 'Private')
    await asked[0]!.answer(DOWN)
    drafts.signedOut()
    drafts.closed(d)
    wait(RETRY_AFTER_MS)
    drafts.retry()
    drafts.leave()
    drafts.signedIn('noor')
    wait(RETRY_AFTER_MS)
    expect(asked).toHaveLength(1)
    expect(open(null).state.text.body).toBe('')
  })

  it('goes on when the same account signs in again', async () => {
    const { drafts, asked, open } = setUp()
    drafts.signedIn('mira')
    const d = open(noteOf(A, ''))
    drafts.write(d, { body: 'One' })
    drafts.signedOut()
    drafts.closed(d)
    expect(asked).toEqual([])
    drafts.signedIn('mira')
    expect(bodies(asked)).toEqual(['One'])
  })

  it('forgets everything on signing out', async () => {
    const { drafts, asked, open, type } = setUp()
    drafts.signedIn('mira')
    const d = open(noteOf(A, ''))
    type(d, 'One')
    await asked[0]!.answer(DOWN)
    drafts.forget()
    drafts.closed(d)
    drafts.signedIn('mira')
    expect(asked).toHaveLength(1)
    expect(drafts.find(A, NEW_NOTE)).toBeNull()
  })
})

describe('what each save says of itself, for the server to keep them in order', () => {
  const parts = (save: string | undefined) => {
    const [, editor, n] = /^([0-9a-f]{24}):(\d+)$/.exec(save ?? '') ?? []
    return { editor, n: Number(n) }
  }

  it('is its editor and a number that rises with every send, a retry’s too', async () => {
    const { asked, wait, open, type } = setUp()
    const d = open(noteOf(B, ''))
    type(d, 'One')
    await asked[0]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    await asked[1]!.answer()
    type(d, 'One two')
    const saves = asked.map((a) => parts(a.save))
    expect(new Set(saves.map((s) => s.editor)).size).toBe(1)
    expect(saves.map((s) => s.n)).toEqual([1, 2, 3])
  })

  it('names another editor for another draft, and for the same note opened afresh', async () => {
    const { drafts, asked, open, type } = setUp()
    const first = open(noteOf(B, ''))
    type(first, 'One')
    type(open(noteOf(C, '')), 'Two')
    await asked[0]!.answer()
    drafts.closed(first)
    type(open(noteOf(B, 'One')), 'One more')
    expect(new Set(asked.map((a) => parts(a.save).editor)).size).toBe(3)
  })

  it('goes on rising from the request that made the note to the changes after it', async () => {
    const { asked, open, type } = setUp()
    const d = open(null)
    type(d, 'One')
    await asked[0]!.answer()
    type(d, 'One two')
    expect(asked.map((a) => [a.id, parts(a.save).n])).toEqual([
      [null, 1],
      [A, 2],
    ])
    expect(parts(asked[1]!.save).editor).toBe(parts(asked[0]!.save).editor)
  })

  it('a request called back and answered all the same is not taken for saved', async () => {
    const { drafts, asked, saved, open, type } = setUp()
    const d = open(noteOf(A, 'base'))
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    drafts.leave()
    await asked[0]!.answer()
    expect([d.state.kept?.body, savingWords(d.state), saved]).toEqual(['base', 'Saving…', []])
    await asked[1]!.answer()
    expect([d.state.kept?.body, savingWords(d.state), saved]).toEqual([
      'One two',
      'Saved',
      ['One two'],
    ])
  })

  it('carries what every request called back before it had changed', () => {
    const { drafts, asked, open, wait } = setUp()
    const d = open(noteOf(A, 'base'))
    drafts.write(d, { title: 'Named' })
    wait(SAVE_AFTER_MS)
    drafts.write(d, { title: '' })
    drafts.leave()
    // The page stayed after all, and more was written before any answer.
    drafts.write(d, { body: 'base and more' })
    drafts.leave()
    // The server may have the name from the first, and write nothing of the second.
    expect(asked.at(-1)!.sent).toEqual({ title: null, body: 'base and more' })
  })
})

describe('a text written by a name of its own, as a day’s note is, before there is any', () => {
  type Saved = { change: unknown; how: Send; answer: (failure?: Error | null) => Promise<void> }

  function day() {
    const set = setUp()
    const sent: Saved[] = []
    const written: string[] = []
    const d = set.drafts.take(null, 'day:2026-10-22', {
      patch: (change, how) =>
        new Promise<NoteResponse | null>((resolve, reject) =>
          sent.push({
            change,
            how,
            answer: async (failure) => {
              if (failure) reject(failure)
              else resolve(failure === null ? null : noteOf(A, change.body ?? '', null, 5))
              await new Promise((r) => setImmediate(r))
            },
          }),
        ),
      saved: (note) => written.push(note.body),
    })
    set.drafts.opened(d)
    return { ...set, d, sent, written }
  }

  it('sends what was typed since its first save, as the page goes', () => {
    const { drafts, d, sent, type } = day()
    type(d, 'One')
    drafts.write(d, { body: 'One two' })
    drafts.leave()
    expect(sent.map((s) => [s.change, s.how.keepalive, s.how.signal.aborted])).toEqual([
      [{ body: 'One' }, true, true],
      [{ body: 'One two' }, true, false],
    ])
    expect(sent.map((s) => s.how.save?.split(':')[1])).toEqual(['1', '2'])
  })

  it('sends the blank it was emptied to, as the page goes', () => {
    const { drafts, d, sent, type } = day()
    type(d, 'One')
    drafts.write(d, { body: '' })
    drafts.leave()
    expect(sent.map((s) => s.change)).toEqual([{ body: 'One' }, { body: '' }])
  })

  it('takes an answer of no note to a blank save as all saved', async () => {
    const { drafts, d, sent, written, type, wait } = day()
    type(d, 'One')
    drafts.write(d, { body: '' })
    drafts.leave()
    await sent[1]!.answer(null)
    wait(RETRY_AFTER_MS)
    expect([d.state.id, d.state.error, written, drafts.hasUnsaved()]).toEqual([
      null,
      null,
      [],
      false,
    ])
    expect(sent).toHaveLength(2)
    // The page stayed after all: the next words go as before.
    type(d, 'Two')
    await sent[2]!.answer()
    expect([d.state.kept?.body, savingWords(d.state)]).toEqual(['Two', 'Saved'])
  })

  it('tries a failed first save again by itself: sent twice it is still one note', async () => {
    const { d, sent, wait, type } = day()
    type(d, 'One')
    await sent[0]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    expect(sent.map((s) => s.change)).toEqual([{ body: 'One' }, { body: 'One' }])
  })
})

describe('a save that failed with no word of what was done', () => {
  it('is not taken for unsent: words put back as they were are sent', async () => {
    const { drafts, asked, open, type, wait } = setUp()
    const d = open(noteOf(A, 'One', 'Name'))
    type(d, 'One two')
    await asked[0]!.answer(DOWN)
    drafts.write(d, { body: 'One' })
    expect(savingWords(d.state)).not.toBe('Saved')
    wait(SAVE_AFTER_MS)
    // The body alone is in doubt: the name is not sent over another's.
    expect(asked[1]!.sent).toEqual({ body: 'One' })
    await asked[1]!.answer()
    expect([savingWords(d.state), drafts.hasUnsaved()]).toEqual(['Saved', false])
    type(d, 'One')
    expect(asked).toHaveLength(2)
  })

  it('was not done when the server refused it: words put back are saved as they are', async () => {
    const { drafts, asked, open, type, wait } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'One two')
    await asked[0]!.answer(REFUSED)
    drafts.write(d, { body: 'One' })
    wait(SAVE_AFTER_MS)
    expect([asked.length, drafts.hasUnsaved()]).toEqual([1, false])
  })

  it('may have made a day’s note: emptying it sends the blank', async () => {
    const { drafts, wait } = setUp()
    const sent: unknown[] = []
    const d = drafts.take(null, 'day:2026-10-22', {
      patch: (change) => {
        sent.push(change)
        return Promise.reject(DOWN)
      },
      saved: () => {},
    })
    drafts.opened(d)
    drafts.write(d, { body: 'One' })
    wait(SAVE_AFTER_MS)
    await new Promise((r) => setImmediate(r))
    drafts.write(d, { body: '' })
    wait(SAVE_AFTER_MS)
    expect(sent).toEqual([{ body: 'One' }, { body: '' }])
  })
})

describe('a first save by name that landed, its answer lost, and the day read as empty before it', () => {
  for (const when of ['after', 'before'] as const)
    it(`words deleted ${when} the answer are deleted on the server too`, async () => {
      const { drafts, wait } = setUp()
      const sent: { change: unknown; done: (failure?: Error) => Promise<void> }[] = []
      const d = drafts.take(null, 'day:2026-10-22', {
        patch: (change) =>
          new Promise((resolve, reject) =>
            sent.push({
              change,
              done: async (failure) => {
                if (failure) reject(failure)
                else resolve(null)
                await new Promise((r) => setImmediate(r))
              },
            }),
          ),
        saved: () => {},
      })
      drafts.opened(d)
      drafts.write(d, { body: 'One' })
      wait(SAVE_AFTER_MS)
      if (when === 'before') drafts.write(d, { body: '' })
      await sent[0]!.done(DOWN)
      drafts.goneElsewhere(d)
      if (when === 'after') drafts.write(d, { body: '' })
      expect(drafts.hasUnsaved()).toBe(true)
      wait(RETRY_AFTER_MS)
      expect(sent.map((s) => s.change)).toEqual([{ body: 'One' }, { body: '' }])
      await sent[1]!.done()
      expect([d.state.kept, d.state.error, drafts.hasUnsaved()]).toEqual([null, null, false])
    })
})

describe('a text read as gone, taken away elsewhere', () => {
  /** Written by a name, as a day's note; its saves are never answered. */
  function byName() {
    const { drafts, wait } = setUp()
    const sent: { change: unknown }[] = []
    const open = (note: NoteResponse | null) => {
      const d = drafts.take(note, 'day:2026-10-22', {
        patch: (change) => {
          sent.push({ change })
          return new Promise(() => {})
        },
        saved: () => {},
      })
      drafts.opened(d)
      return d
    }
    return { drafts, sent, open, wait }
  }

  it('empties, and the next words make another', async () => {
    const { drafts, sent, open, wait } = byName()
    const d = open(noteOf(A, 'One'))
    drafts.goneElsewhere(d)
    expect(d.state).toMatchObject({ text: { title: '', body: '' }, id: null, kept: null })
    expect(savingWords(d.state)).toBe('')
    drafts.write(d, { body: 'New' })
    wait(SAVE_AFTER_MS)
    expect(sent.map((s) => s.change)).toEqual([{ body: 'New' }])
  })

  it('keeps words not yet saved, and sends them even put back to what they were', () => {
    const { drafts, sent, open, wait } = byName()
    const d = open(noteOf(A, 'One'))
    drafts.write(d, { body: 'One two' })
    drafts.goneElsewhere(d)
    expect(d.state.text.body).toBe('One two')
    // The server has not even these.
    drafts.write(d, { body: 'One' })
    wait(SAVE_AFTER_MS)
    expect(sent.map((s) => s.change)).toEqual([{ body: 'One' }])
  })

  it('is not heeded while a save is on its way', () => {
    const { drafts, open, wait } = byName()
    const d = open(null)
    drafts.write(d, { body: 'One' })
    wait(SAVE_AFTER_MS)
    drafts.goneElsewhere(d)
    expect([d.state.text.body, savingWords(d.state)]).toEqual(['One', 'Saving…'])
  })
})

describe('a note changed elsewhere, read again here', () => {
  it('is taken by its parts: the text comes in while the name is being written', async () => {
    const { drafts, asked, open, wait } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    drafts.write(d, { title: 'Mine' })
    drafts.reread(d, noteOf(A, 'Theirs', 'Prep', 30))
    expect(d.state.text).toEqual({ title: 'Mine', body: 'Theirs' })
    wait(SAVE_AFTER_MS)
    expect(asked.map((a) => a.sent)).toEqual([{ title: 'Mine' }])
  })

  it('waits for the words here, and is taken when they are put back unsaved', () => {
    const { drafts, asked, open, wait } = setUp()
    const d = open(noteOf(A, 'One'))
    drafts.write(d, { body: 'One!' })
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    expect(d.state.text.body).toBe('One!')
    drafts.write(d, { body: 'One' })
    wait(SAVE_AFTER_MS)
    expect([d.state.text.body, savingWords(d.state)]).toEqual(['Theirs', 'Saved'])
    expect(asked).toEqual([])
  })

  it('waits for an IME, for what a save on its way had missed too', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'Oneni')
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    drafts.composes(d, true)
    await asked[0]!.answer()
    expect(d.state.text.body).toBe('Oneni')
    drafts.composes(d, false)
    expect(d.state.text.body).toBe('Theirs')
  })

  it('made there before it is here, is the one written in', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null, 'meeting@day')
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    type(d, 'Theirs, and mine')
    expect(asked.map((a) => a.id)).toEqual([A])
  })

  it('made again under another id is another note', () => {
    const { drafts, open } = setUp()
    const d = open(noteOf(A, 'One'))
    drafts.reread(d, noteOf(B, 'Theirs', null, 30))
    expect(d.state).toMatchObject({ id: A, text: { body: 'One' } })
  })
})

describe('a first save that landed, its answer lost, and the note found on reading again', () => {
  for (const when of ['before', 'after'] as const)
    it(`words deleted ${when} the note is found are deleted in it`, async () => {
      const { drafts, asked, open, type, wait } = setUp()
      const d = open(null, 'meeting@day')
      type(d, 'Hello')
      await asked[0]!.answer(DOWN)
      const found = noteOf(A, 'Hello', null, 30)
      if (when === 'after') drafts.reread(d, found)
      drafts.write(d, { body: '' })
      if (when === 'before') drafts.reread(d, found)
      expect(d.state.text.body).toBe('')
      wait(SAVE_AFTER_MS)
      expect(asked.slice(1)).toMatchObject([{ id: A, sent: { body: '' } }])
    })

  it('is the one written in, and saved, without another', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null, 'meeting@day')
    type(d, 'Hello')
    await asked[0]!.answer(DOWN)
    drafts.reread(d, noteOf(A, 'Hello', null, 30))
    expect(savingWords(d.state)).toBe('Saved')
    type(d, 'Hello again')
    expect(asked.slice(1)).toMatchObject([{ id: A, sent: { body: 'Hello again' } }])
  })

  it('a note there with other words is another’s, and the words here join it', async () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null, 'meeting@day')
    type(d, 'Hello')
    await asked[0]!.answer(DOWN)
    drafts.reread(d, noteOf(A, 'Theirs', null, 30))
    expect(d.state).toMatchObject({ id: A, text: { body: 'Theirs\n\nHello' }, error: null })
  })
})

it('a note put back to its old words after a save of others was not answered sends them', async () => {
  const { drafts, asked, open, type, wait } = setUp()
  const d = open(noteOf(A, 'One'))
  type(d, 'Two')
  await asked[0]!.answer(DOWN)
  drafts.reread(d, noteOf(A, 'Two', null, 30))
  drafts.write(d, { body: 'One' })
  wait(SAVE_AFTER_MS)
  expect(asked.slice(1)).toMatchObject([{ id: A, sent: { body: 'One' } }])
})

describe('a first save refused, as the place got its note elsewhere', () => {
  const theirs = noteOf(B, 'Theirs', null, 30)
  /** `Mine` written where there is no note yet, its create on its way. */
  function begun() {
    const all = setUp()
    const d = all.open(null, 'meeting@day')
    all.type(d, 'Mine')
    return { ...all, d }
  }

  it('joins: their words, a blank line, then the words here, saved to their note', async () => {
    const { drafts, asked, wait, d, type } = begun()
    drafts.write(d, { body: 'Mine, more' })
    await asked[0]!.answer(new There(theirs))
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine, more' }, error: null })
    wait(SAVE_AFTER_MS)
    expect(asked[1]).toMatchObject({ id: B, sent: { body: 'Theirs\n\nMine, more' } })
    await asked[1]!.answer()
    type(d, 'Theirs\n\nMine, more still')
    await asked[2]!.answer()
    expect([asked.length, asked[2]!.id, savingWords(d.state)]).toEqual([3, B, 'Saved'])
  })

  it('joins one time only, though tries before it or after it fail', async () => {
    const { drafts, asked, wait, d } = begun()
    await asked[0]!.answer(DOWN)
    wait(RETRY_AFTER_MS)
    await asked[1]!.answer(new There(theirs))
    // Read again meanwhile, as it was.
    drafts.reread(d, theirs)
    wait(SAVE_AFTER_MS)
    await asked[2]!.answer(DOWN)
    drafts.reread(d, theirs)
    wait(RETRY_AFTER_MS)
    expect(asked.slice(2).map((a) => [a.id, a.sent.body])).toEqual([
      [B, 'Theirs\n\nMine'],
      [B, 'Theirs\n\nMine'],
    ])
  })

  it('two answers lost, and read from between the two: its words are there one time', async () => {
    const { drafts, asked, wait, d } = begun()
    await asked[0]!.answer(DOWN)
    drafts.write(d, { body: 'Mine more' })
    wait(SAVE_AFTER_MS)
    // The first was added under theirs; the second is not in what is read.
    drafts.reread(d, noteOf(B, 'Theirs\n\nMine', null, 31))
    await asked[1]!.answer(DOWN)
    expect(d.state.text.body).toBe('Theirs\n\nMine more')
  })

  it('joins once its page has gone too, and has nothing to say', async () => {
    const { drafts, asked, said, d } = begun()
    drafts.closed(d)
    await asked[0]!.answer(new There(theirs))
    drafts.flush(d)
    await asked[1]!.answer()
    expect([asked[1]!.sent.body, said, drafts.hasUnsaved()]).toEqual(['Theirs\n\nMine', [], false])
  })

  it('takes theirs alone where nothing is written here any more, or the same', async () => {
    for (const body of ['', 'Theirs']) {
      const { drafts, asked, wait, d } = begun()
      drafts.write(d, { body })
      await asked[0]!.answer(new There(theirs))
      wait(SAVE_AFTER_MS)
      expect([d.state.id, d.state.text.body, savingWords(d.state)]).toEqual([B, 'Theirs', 'Saved'])
      expect(asked).toHaveLength(1)
    }
  })

  it('keeps the words here alone where theirs is blank', async () => {
    const { asked, d } = begun()
    await asked[0]!.answer(new There(noteOf(B, '\n', null, 30)))
    expect(d.state).toMatchObject({ id: B, text: { body: 'Mine' } })
  })

  it('waits for an IME, then joins', async () => {
    const { drafts, asked, d } = begun()
    drafts.composes(d, true)
    await asked[0]!.answer(new There(theirs))
    expect(d.state).toMatchObject({ text: { body: 'Mine' }, error: null })
    drafts.composes(d, false)
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine' } })
  })

  it('does not join its own words, where the note there is the one made here', async () => {
    const { drafts, asked, wait, d } = begun()
    drafts.write(d, { body: 'Mine, more' })
    await asked[0]!.answer(new There(noteOf(d.newId, 'Mine', null, 30)))
    expect(d.state).toMatchObject({ id: d.newId, text: { body: 'Mine, more' }, error: null })
    wait(SAVE_AFTER_MS)
    expect(asked[1]).toMatchObject({ id: d.newId, sent: { body: 'Mine, more' } })
  })

  it('read before the first save, is joined with no create', () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(null, 'meeting@day')
    drafts.write(d, { body: 'Mine' })
    drafts.reread(d, theirs)
    wait(SAVE_AFTER_MS)
    expect(asked).toMatchObject([{ id: B, sent: { body: 'Theirs\n\nMine' } }])
  })
})

describe('a save that landed, its answer lost, and its own words read back', () => {
  for (const kind of ['a note', 'a text with a name of its own'] as const)
    it(`${kind}: it is saved, and words added elsewhere since are taken, not removed`, async () => {
      const { drafts, asked, wait, open, type } = setUp()
      const sent: unknown[] = []
      const d =
        kind === 'a note'
          ? open(noteOf(A, 'One'))
          : drafts.take(noteOf(A, 'One'), 'task:1', {
              patch: (change) => {
                sent.push(change)
                return Promise.reject(DOWN)
              },
              saved: () => {},
            })
      drafts.opened(d)
      type(d, 'One two')
      if (kind === 'a note') await asked[0]!.answer(DOWN)
      else await new Promise((r) => setImmediate(r))
      expect(d.state.error).toBe(DOWN)
      drafts.reread(d, noteOf(A, 'One two', null, 30))
      expect([d.state.error, savingWords(d.state)]).toEqual([null, 'Saved'])
      drafts.reread(d, noteOf(A, 'One two three', null, 31))
      wait(RETRY_AFTER_MS)
      expect(d.state.text.body).toBe('One two three')
      expect(asked.length + sent.length).toBe(1)
    })

  it('words written since are a change to it', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'One two')
    await asked[0]!.answer(DOWN)
    drafts.write(d, { body: 'One two!' })
    drafts.reread(d, noteOf(A, 'One two', null, 30))
    expect(d.state.text.body).toBe('One two!')
    wait(SAVE_AFTER_MS)
    expect(bodies(asked)).toEqual(['One two', 'One two!'])
  })

  it('a name read as it was before is not taken for the server’s: put back, it is sent', async () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, 'One', 'Prep'))
    drafts.write(d, { title: 'Mine' })
    wait(SAVE_AFTER_MS)
    await asked[0]!.answer(DOWN)
    // Asked for before the save landed.
    drafts.reread(d, noteOf(A, 'One', 'Prep'))
    drafts.write(d, { title: 'Prep' })
    wait(SAVE_AFTER_MS)
    expect(asked[1]!.sent).toEqual({ title: 'Prep' })
  })
})

describe('a first write, from a page that may not be there for the answer', () => {
  /** A day's note, written by its name, before there is any. */
  function day() {
    const set = setUp()
    const sent: { change: unknown; how: Send; answer: (note: NoteResponse) => Promise<void> }[] = []
    const d = set.drafts.take(null, 'day:2026-10-22', {
      patch: (change, how) =>
        new Promise<NoteResponse>((resolve) =>
          sent.push({
            change,
            how,
            answer: async (note) => {
              resolve(note)
              await new Promise((r) => setImmediate(r))
            },
          }),
        ),
      saved: () => {},
    })
    set.drafts.opened(d)
    return { ...set, d, sent }
  }

  it('says so when it is sent as the page is hidden, or goes', () => {
    const { drafts, asked, open } = setUp()
    drafts.write(open(null, 'meeting@day'), { body: 'One' })
    drafts.leave()
    expect(asked.map((a) => a.leaving)).toEqual([true])
  })

  it('is sent again to say so where one on its way did not, though with the same words', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(null, 'meeting@day')
    type(d, 'One')
    drafts.leave()
    drafts.leave()
    expect(asked.map((a) => [madeAs(a), a.sent.body, a.leaving, a.isAborted()])).toEqual([
      [d.newId, 'One', false, true],
      [d.newId, 'One', true, false],
    ])
  })

  it('by name, is sent again in the same way, with all its words', () => {
    const { drafts, d, sent, type } = day()
    type(d, 'One')
    drafts.leave()
    expect(sent.map((s) => [s.change, s.how.leaving, s.how.first])).toEqual([
      [{ body: 'One' }, false, d.newId],
      [{ body: 'One' }, true, d.newId],
    ])
  })

  it('by name, names the id while no note is known, and not after', async () => {
    const { d, sent, type } = day()
    type(d, 'One')
    await sent[0]!.answer(noteOf(d.newId, 'One', null, 5))
    type(d, 'One two')
    expect(sent.map((s) => s.how.first)).toEqual([d.newId, undefined])
  })
})

describe('a first write answered with the note its words were added under', () => {
  const added = noteOf(B, 'Theirs\n\nMine', null, 30)

  it('goes on in that note, with its words', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    const d = open(null, 'meeting@day')
    type(d, 'Mine')
    await asked[0]!.answer(added)
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine' } })
    expect(savingWords(d.state)).toBe('Saved')
    wait(SAVE_AFTER_MS)
    expect(asked).toHaveLength(1)
    drafts.write(d, { body: 'Theirs\n\nMine!' })
    wait(SAVE_AFTER_MS)
    expect(asked[1]).toMatchObject({ id: B, sent: { body: 'Theirs\n\nMine!' } })
  })

  it('puts what was written meanwhile where its words went, not over theirs', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    const d = open(null, 'meeting@day')
    type(d, 'Mine')
    drafts.write(d, { body: 'Mine, more' })
    await asked[0]!.answer(added)
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine, more' } })
    wait(SAVE_AFTER_MS)
    expect(asked[1]).toMatchObject({ id: B, sent: { body: 'Theirs\n\nMine, more' } })
  })
})

describe('a first write by name, where the note was made elsewhere', () => {
  const theirs = noteOf(B, 'Theirs', null, 30)
  function begun() {
    const set = setUp()
    const sent: unknown[] = []
    const d = set.drafts.take(null, 'day:2026-10-22', {
      patch: (change) => {
        sent.push(change)
        return sent.length === 1
          ? Promise.reject(new There(theirs))
          : new Promise<NoteResponse>(() => {})
      },
      saved: () => {},
    })
    set.drafts.opened(d)
    return { ...set, d, sent }
  }

  it('refused, joins as a create does', async () => {
    const { drafts, wait, d, sent } = begun()
    drafts.write(d, { body: 'Mine' })
    wait(SAVE_AFTER_MS)
    await new Promise((r) => setImmediate(r))
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine' }, error: null })
    wait(SAVE_AFTER_MS)
    expect(sent).toEqual([{ body: 'Mine' }, { body: 'Theirs\n\nMine' }])
  })

  it('is not taken away by what the page had read before there was one', async () => {
    const { drafts, wait, d, sent } = begun()
    drafts.write(d, { body: 'Mine' })
    wait(SAVE_AFTER_MS)
    await new Promise((r) => setImmediate(r))
    drafts.goneElsewhere(d)
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine' } })
    wait(SAVE_AFTER_MS)
    expect(sent).toEqual([{ body: 'Mine' }, { body: 'Theirs\n\nMine' }])
  })

  it('read before it is sent, is joined with no first write', () => {
    const { drafts, wait, d, sent } = begun()
    drafts.write(d, { body: 'Mine' })
    drafts.reread(d, theirs)
    expect(d.state).toMatchObject({ id: B, text: { body: 'Theirs\n\nMine' } })
    wait(SAVE_AFTER_MS)
    expect(sent).toEqual([{ body: 'Theirs\n\nMine' }])
  })
})

it('words that theirs already ends with are not added to it again', () => {
  const { drafts, asked, wait, open } = setUp()
  const d = open(null, 'meeting@day')
  drafts.write(d, { body: 'Ship it\n' })
  drafts.reread(d, noteOf(B, 'Theirs\r\n\r\nShip it', null, 30))
  wait(SAVE_AFTER_MS)
  expect([d.state.id, d.state.text.body, asked.length]).toEqual([B, 'Theirs\r\n\r\nShip it', 0])
})

describe('words added under a note made elsewhere, the answer lost', () => {
  const theirs = 'Minutes'
  async function left() {
    const all = setUp()
    const d = all.open(null, 'meeting@day')
    all.drafts.write(d, { body: 'mine' })
    all.drafts.leave()
    all.drafts.write(d, { body: 'mine more' })
    await all.asked[0]!.answer(DOWN)
    return { ...all, d }
  }

  it('read back, are not added again: what is written since takes their place', async () => {
    const { drafts, asked, wait, d } = await left()
    drafts.reread(d, noteOf(B, `${theirs}\n\nmine`, null, 30))
    expect(d.state).toMatchObject({ id: B, text: { body: `${theirs}\n\nmine more` } })
    wait(SAVE_AFTER_MS)
    expect(asked[1]).toMatchObject({ id: B, sent: { body: `${theirs}\n\nmine more` } })
  })

  it('not there after all, are joined to it', async () => {
    const { drafts, d } = await left()
    drafts.reread(d, noteOf(B, theirs, null, 30))
    expect(d.state.text.body).toBe(`${theirs}\n\nmine more`)
  })

  it('are not taken for the end of a word of theirs', async () => {
    const { drafts, d } = await left()
    drafts.reread(d, noteOf(B, 'Undermine', null, 30))
    expect(d.state.text.body).toBe('Undermine\n\nmine more')
  })
})

describe('a text longer than a note may be', () => {
  const long = (over: number) => 'x'.repeat(NOTE_MOST + over)

  it('is not sent, stays, and says by how much, until enough of it is gone', async () => {
    const { drafts, asked, wait, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, long(3))
    expect([d.state.text.body.length, overBy(d.state), savingWords(d.state)]).toEqual([
      NOTE_MOST + 3,
      3,
      '',
    ])
    drafts.retry()
    drafts.flush(d, { again: true })
    wait(RETRY_AFTER_MS)
    expect([asked.length, drafts.wouldLose(), drafts.hasUnsaved()]).toEqual([0, true, true])
    type(d, long(0))
    expect([bodies(asked)[0]!.length, drafts.wouldLose()]).toEqual([NOTE_MOST, false])
    await asked[0]!.answer()
    expect(savingWords(d.state)).toBe('Saved')
  })

  it('left, is said at the foot; and does not hold up signing out', async () => {
    const { drafts, open } = setUp()
    const d = open(noteOf(A, 'One'))
    drafts.write(d, { body: long(1) })
    drafts.closed(d)
    expect(drafts.standing()).toBe(d)
    expect(await drafts.finish(3000)).toBe(false)
  })

  it('is said at the foot while it is written too, until it fits or that is closed', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    drafts.write(d, { body: long(1) })
    expect(drafts.standing()).toBeNull()
    type(d, long(2))
    expect(drafts.standing()).toBe(d)
    // Between one key and the next it stays.
    drafts.write(d, { body: long(1) })
    expect(drafts.standing()).toBe(d)
    drafts.write(d, { body: long(0) })
    expect([drafts.standing(), asked.length]).toEqual([null, 0])
    type(d, long(1))
    drafts.dismiss(d)
    type(d, long(2))
    expect(drafts.standing()).toBeNull()
  })

  it('as the page goes, does not call back the shorter words on their way', () => {
    const { drafts, asked, open, type } = setUp()
    const d = open(noteOf(A, 'One'))
    type(d, 'One two')
    drafts.write(d, { body: long(1) })
    drafts.leave()
    expect(asked.map((a) => [a.sent.body, a.isAborted()])).toEqual([['One two', false]])
  })

  it('that the server has so can still be named', () => {
    const { drafts, asked, wait, open } = setUp()
    const d = open(noteOf(A, long(5)))
    drafts.write(d, { title: 'Long' })
    wait(SAVE_AFTER_MS)
    expect(asked.map((a) => a.sent)).toEqual([{ title: 'Long' }])
  })
})

it('a note joined with the same words, then read as emptied elsewhere, is emptied', async () => {
  const { drafts, wait } = setUp()
  const theirs = noteOf(B, 'Same', null, 30)
  const d = drafts.take(null, 'day:2026-10-22', {
    patch: () => Promise.reject(new There(theirs)),
    saved: () => {},
  })
  drafts.opened(d)
  drafts.write(d, { body: 'Same' })
  wait(SAVE_AFTER_MS)
  await new Promise((r) => setImmediate(r))
  // What the page had read before there was a note is no news.
  drafts.goneElsewhere(d)
  expect(d.state).toMatchObject({ id: B, text: { body: 'Same' } })
  // The page's own read of it, then of none.
  drafts.reread(d, { ...theirs })
  drafts.goneElsewhere(d)
  expect(d.state).toMatchObject({ id: null, text: { body: '' } })
})
