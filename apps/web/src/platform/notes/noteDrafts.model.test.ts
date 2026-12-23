import { idFrom, noteId, type NoteId } from '@ctws/contracts'
import { carryFrom, linesAt, type OwnPart, partIn, textBefore, withPart } from '@ctws/core'
import { expect, it } from 'vitest'
import { newUuid } from '../http/saveEditor'
import { type NoteDraft, NoteDrafts, type NoteHost, type Send } from './noteDrafts'

/**
 * Pages that write in one note at the same time, over a line that is slow, late or cut, as chance
 * has it. Whatever came in what order: once all is answered, each word written is there one time,
 * what its writer deleted is gone, and every page shows it so.
 */

const DOWN = new Error('No answer')
const GONE = new Error('Note not found')
const MADE = idFrom(noteId, '0199f0d6-0000-7000-8000-00000000000a')

type Kind = 'day' | 'meeting' | 'note'
type Note = { id: NoteId; title: null; body: string; updatedAt: string }
type Asked = {
  /** A first write's own id, which names its part of the note. */
  first: NoteId | null
  creates: boolean
  body: string | undefined
  how: Send
  outcome: Note | null | Error | undefined
  answered: boolean
  /** Sent to a server that has since restarted: it is never carried out. */
  died?: boolean
  resolve: (note: never) => void
  reject: (error: Error) => void
}

/** The same numbers each time, from one seed. */
function dice(seed: number) {
  let at = seed
  const next = () => (at = (at * 1664525 + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < 5; i++) next()
  return next
}

const settled = () => new Promise((r) => setImmediate(r))

/** The server's rules for a save, in short: by its number, and by what it was written from. */
function server(kind: Kind) {
  let clock = 1
  const iso = () => String(clock++).padStart(9, '0')
  const lasts = new Map<string, number>()
  const parts = new Map<string, OwnPart>()
  /** The one that went last: its id is not used again. */
  let gone: NoteId | null = null
  let note: Note | null =
    kind === 'note' ? { id: MADE, title: null, body: 'z1\nz2', updatedAt: iso() } : null
  let isWrittenOn = false
  /** Whether the note is as the first write that made it left it. */
  let isUntouched = false
  const put = (id: NoteId, body: string) => {
    isUntouched = false
    const isGone = kind === 'day' && body.trim() === ''
    if (isGone) gone = id
    note = isGone ? null : { id, title: null, body, updatedAt: iso() }
    if (isGone) parts.clear()
  }
  /** What a first write put in the note, where that is not remembered. */
  const recovered = (there: Note, id: NoteId, body: string, how: Send): OwnPart | null => {
    const made = there.id === id
    if (made && isUntouched) return { words: there.body, made }
    const sent = (how.from ?? []).map((f) => textBefore(body, f))
    const words = partIn(there.body, sent, body, made)
    return words === null ? null : { words, made }
  }
  const written = ({ first, creates, body = '', how }: Asked, last: number | undefined) => {
    if (first && note) {
      const part = parts.get(first) ?? recovered(note, first, body, how)
      const next = withPart(note.body, body, part)
      if (next === null) return
      if (part && !part.made && linesAt(note.body, part.words) < 0) isWrittenOn = true
      put(note.id, next)
      if (note) parts.set(first, { words: body, made: part?.made ?? false })
    } else if (first && body.trim() !== '') {
      parts.set(first, { words: body, made: true })
      put(first === gone ? idFrom(noteId, newUuid()) : first, body)
      isUntouched = true
    } else if (creates) throw GONE
    else if (note && !first) {
      put(note.id, carryFrom(note.body, body, how.from, last))
    }
  }
  return {
    note: () => note,
    /** Restarted: nothing is remembered. */
    forget() {
      lasts.clear()
      parts.clear()
    },
    /**
     * Whether a first write came again when others had written on its own lines: they are not to be
     * told from theirs then, and it is put in once more, rather than lost.
     */
    isWrittenOn: () => isWrittenOn,
    land(q: Asked) {
      const [editor, n] = q.how.save!.split(':') as [string, string]
      const last = lasts.get(editor)
      try {
        if (last === undefined || Number(n) > last) {
          written(q, last)
          lasts.set(editor, Number(n))
        } else if (!note && q.creates) throw GONE
        q.outcome = note
      } catch (error) {
        q.outcome = error as Error
      }
    },
  }
}

function page(name: string, kind: Kind, there: Note | null, wire: Asked[]) {
  const timers = new Set<{ at: number; run: () => void }>()
  let now = 0
  const ask = (q: Pick<Asked, 'first' | 'creates' | 'body' | 'how'>) =>
    new Promise<never>((resolve, reject) =>
      wire.push({ ...q, outcome: undefined, answered: false, resolve, reject }),
    )
  const drafts = new NoteDrafts({
    patch: (_id, { body }, how) => ask({ first: null, creates: false, body, how }),
    make: (create) => create(),
    isRefusal: (e) => e === GONE,
    isMissing: (e) => e === GONE,
    isOffline: () => false,
    outlives: () => true,
    mayHaveLanded: (e) => e === DOWN,
    failed: () => {},
    after: (ms, run) => {
      const timer = { at: now + ms, run }
      timers.add(timer)
      return () => void timers.delete(timer)
    },
  })
  const host: NoteHost =
    kind === 'day'
      ? {
          patch: ({ body }, how) => ask({ first: how.first ?? null, creates: false, body, how }),
          saved: () => {},
        }
      : {
          create: ({ id, body }, how) => ask({ first: id, creates: true, body, how }),
          saved: () => {},
        }
  const d: NoteDraft = drafts.take(there, kind, host)
  drafts.opened(d)
  return {
    name,
    drafts,
    d,
    words: [] as string[],
    cut: [] as string[],
    composing: false,
    text: () => d.state.text.body,
    wait(ms: number) {
      now += ms
      for (const t of [...timers]) if (t.at <= now && timers.delete(t)) t.run()
    },
  }
}
type Page = ReturnType<typeof page>

/** Words that every writer writes, beside the one that is only this one's. */
const SHARED = ['', 'the ', 'call ', 'call the ', 'about the ']

/** Something typed: a word at an end or on a line of its own, at times one of its own deleted. */
function type(x: Page, next: () => number) {
  const word = `${x.name}${x.words.length + 1}`
  x.words.push(word)
  const said = `${SHARED[Math.floor(next() * SHARED.length)]!}${word}`
  const body = x.text()
  const k = next()
  const write = (text: string) => x.drafts.write(x.d, { body: text })
  if (body === '') write(said)
  else if (k < 0.7) write(`${body} ${said}`)
  else write(k < 0.85 ? `${body}\n${said}` : `${said} ${body}`)
  if (next() < 0.12) {
    const own = x.words[Math.floor(next() * x.words.length)]!
    x.cut.push(own)
    write(x.text().replace(new RegExp(`${own}\\b`), ''))
  }
}

type Ways = { alone?: boolean; forgets?: boolean }

/** One run: what went wrong in it, or null, and all that was done. */
async function run(
  seed: number,
  { alone, forgets }: Ways = {},
): Promise<{ wrong: string | null; log: string[] }> {
  const next = dice(seed * 7919)
  const kind = (['day', 'meeting', 'note'] as const)[Math.floor(next() * 3)]!
  const composes = next() < 0.3
  const wire: Asked[] = []
  const at = server(kind)
  const names = next() < 0.4 ? ['a', 'b', 'c'] : ['a', 'b']
  const pages = names.slice(0, alone ? 1 : undefined).map((n) => page(n, kind, at.note(), wire))
  const log: string[] = [kind]
  const say = (x: Page, what: string) => log.push(`${x.name} ${what}: ${JSON.stringify(x.text())}`)
  const answer = async (q: Asked, isLost: boolean) => {
    q.answered = true
    if (isLost || q.outcome === undefined) q.reject(DOWN)
    else if (q.outcome instanceof Error) q.reject(q.outcome)
    else q.resolve(q.outcome as never)
    await settled()
  }
  const steps = 6 + Math.floor(next() * 18)
  for (let i = 0; i < steps; i++) {
    const x = pages[Math.floor(next() * pages.length)]!
    const k = next()
    const open = wire.filter((q) => !q.answered)
    const there = at.note()
    if (forgets && next() < 0.06) {
      at.forget()
      for (const q of open) q.died ||= q.outcome === undefined
      log.push('the server restarts')
    }
    if (k < 0.28) {
      type(x, next)
      say(x, 'writes')
    } else if (k < 0.5) {
      x.wait(k < 0.45 ? 800 : 15_000)
      say(x, 'waits')
    } else if (k < 0.57) {
      x.drafts.leave()
      say(x, 'is hidden')
    } else if (k < 0.62 && composes) {
      x.composing = !x.composing
      x.drafts.composes(x.d, x.composing)
      say(x, x.composing ? 'composes' : 'has composed')
    } else if (k < 0.7 && there) {
      x.drafts.reread(x.d, there)
      say(x, 'reads')
    } else if (open.length > 0) {
      const q = open[Math.floor(next() * open.length)]!
      if (q.outcome === undefined && !q.died && next() < 0.85) {
        at.land(q)
        log.push(`${JSON.stringify(q.body)} lands: ${JSON.stringify(at.note()?.body)}`)
        if (next() < 0.4) continue
      }
      const isLost = next() < 0.4
      await answer(q, isLost)
      log.push(`${JSON.stringify(q.body)} is ${isLost ? 'lost' : 'answered'}`)
    }
    await settled()
  }
  for (const x of pages) if (x.composing) x.drafts.composes(x.d, false)
  const isBusy = () => wire.some((q) => !q.answered) || pages.some((x) => x.drafts.hasUnsaved())
  for (let i = 0; i < 40 && isBusy(); i++) {
    for (const q of wire.filter((w) => !w.answered)) {
      if (q.outcome === undefined && !q.died) at.land(q)
      await answer(q, false)
    }
    for (const x of pages) x.wait(15_000)
    await settled()
  }
  const note = at.note()
  const body = note?.body ?? ''
  if (note) for (const x of pages) x.drafts.reread(x.d, note)
  for (const x of pages) say(x, 'ends')
  log.push(`stored: ${JSON.stringify(body)}`)
  const found = body.match(/[abcz]\d+/g) ?? []
  const cut = pages.flatMap((x) => x.cut)
  const words = [...pages.flatMap((x) => x.words), ...(kind === 'note' ? ['z1', 'z2'] : [])]
  const times = (word: string) => found.filter((f) => f === word).length
  const wrong = isBusy()
    ? 'not saved'
    : words.some((w) => !cut.includes(w) && times(w) === 0)
      ? 'a word lost'
      : !at.isWrittenOn() && words.some((w) => times(w) > 1)
        ? 'a word twice'
        : cut.some((w) => times(w) > 0)
          ? 'a deleted word back'
          : pages.some((x) => x.text() !== body)
            ? 'a page shows another text'
            : null
  return { wrong, log }
}

it('pages writing in one note lose no word, double none, and end with one text', async () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const { wrong, log } = await run(seed)
    expect(wrong, `seed ${seed}\n${log.join('\n')}`).toBeNull()
  }
}, 60_000)

it('a page writing alone gets back nothing it deleted, though the server forgets', async () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const { wrong, log } = await run(seed, { alone: true, forgets: true })
    expect(wrong, `seed ${seed}\n${log.join('\n')}`).toBeNull()
  }
}, 60_000)

it('pages writing in one note lose no word, though the server forgets', async () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const { wrong, log } = await run(seed, { forgets: true })
    // Which of another's words and its own a page had put there is then at times not to be told:
    // they may then be doubled or come back, and none are lost.
    const isBad = wrong !== null && wrong !== 'a word twice' && wrong !== 'a deleted word back'
    expect(isBad ? wrong : null, `seed ${seed}\n${log.join('\n')}`).toBeNull()
  }
}, 60_000)
