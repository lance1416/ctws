import { OBJECT_TYPES, type ObjectType } from '@ctws/contracts'
import { asLinkWords, fromLinkWords, taskTag } from '@ctws/core'
import { createContext, type ReactNode } from 'react'

/** A mention in a note: the thing it names, and the words it was written with. */
export type Mention = {
  type: ObjectType
  id: string
  words: string
  /** The words of the line this is the task of, tagged at its end. */
  line?: string | undefined
}

/**
 * How a mention is drawn where notes are read: the shell gives one, a chip that opens the
 * thing. With none, a mention is its words, never a link: its address goes nowhere outside the app.
 */
export const MentionContext = createContext<((mention: Mention) => ReactNode) | null>(null)

const ADDRESS = /^ctws:\/\/([a-z]+)\/([0-9a-f-]{36})$/i

/** The thing a `ctws://` address names, if it is one of ours. */
export function mentionOf(href: string | undefined): Omit<Mention, 'words'> | null {
  const m = ADDRESS.exec(href ?? '')
  if (!m) return null
  const type = OBJECT_TYPES.find((t) => t === m[1]!.toLowerCase())
  return type ? { type, id: m[2]!.toLowerCase() } : null
}

/** The words of the line a mention ends at `end` in `text`, when it tags the line with its task. */
export function taggedLine(text: string, end: number): string | undefined {
  const from = text.lastIndexOf('\n', end - 1) + 1
  const to = text.indexOf('\n', end)
  const after = text.slice(end, to < 0 ? undefined : to)
  return after.trim() === '' ? taskTag(text.slice(from, end))?.line : undefined
}

/** A mention as notes store it: `[@words](ctws://kind/id)`, as `asLinkWords` writes the words. */
const STORED = /\[(@(?:\\.|[^[\]\\\n])+)\]\((ctws:\/\/[a-z]+\/[0-9a-f-]{36})\)/gi

/** A mention in a stored text, and where its words are in the text as it is typed. */
type Placed = { stored: string; words: string; href: string; from: number; to: number }

/**
 * Notes as they are typed: each mention is its words, `@Mira Chen`, never its address, which
 * nobody can read and a slip of the cursor breaks.
 */
export function mentionsAsWords(source: string): { text: string; mentions: readonly Placed[] } {
  const mentions: Placed[] = []
  let text = ''
  let done = 0
  for (const m of source.matchAll(STORED)) {
    text += source.slice(done, m.index)
    const words = fromLinkWords(m[1]!)
    mentions.push({
      stored: m[0],
      words,
      href: m[2]!,
      from: text.length,
      to: text.length + words.length,
    })
    text += words
    done = m.index + m[0].length
  }
  return { text: text + source.slice(done), mentions }
}

/** How far into a link's words, as they are stored, the first `n` letters of them reach. */
function storedLength(stored: string, n: number): number {
  let at = 0
  for (; n > 0; n--) at += /^\\[\\[\]`$]/.test(stored.slice(at, at + 2)) ? 2 : 1
  return at
}

/**
 * Where a selection in the words of `mentionsAsWords(source)` is in `source` itself; both ends the
 * same for a caret. Inside a mention's words it stays inside them. One that takes a mention's words
 * whole takes its link whole, and so does one that ends partway through them: half a link is none.
 */
export function storedRange(source: string, from: number, to: number): [number, number] {
  // How much longer the stored text is than the words, up to each end and up to here.
  let [start, end, longer] = [from, to, 0]
  for (const { stored, from: at, to: past } of mentionsAsWords(source).mentions) {
    if (to <= at) break
    const whole = from <= at && to >= past
    const inside = from >= at && to <= past && (from < to || to < past)
    if (inside && !whole) {
      // Past the `[` its words come after.
      const words = at + longer + 1
      const place = (n: number) => words + storedLength(stored.slice(1), n - at)
      return [place(from), place(to)]
    }
    if (from > at && from < past) start = at + longer
    longer += stored.length - (past - at)
    if (from >= past) start = from + longer
    end = Math.max(to, past) + longer
  }
  return [start, end]
}

/**
 * The words typed, `next`, as notes store them, where `source` is what was stored before: a mention
 * the typing did not touch is as it was, whoever else has its name. In what did change, each of
 * the words in `links` is a mention again, the longest first; `links` learns the ones taken apart.
 */
export function mentionsAsLinks(source: string, next: string, links: Map<string, string>): string {
  const { text, mentions } = mentionsAsWords(source)
  let same = 0
  while (same < text.length && same < next.length && text[same] === next[same]) same++
  let tail = 0
  const most = Math.min(text.length, next.length) - same
  while (tail < most && text[text.length - 1 - tail] === next[next.length - 1 - tail]) tail++
  const longer = next.length - text.length
  const before = mentions.filter((m) => m.to <= same)
  const after = mentions.filter((m) => !before.includes(m) && m.from >= text.length - tail)
  for (const m of mentions)
    if (!before.includes(m) && !after.includes(m)) links.set(m.words, m.href)

  /** `next` between two of its places, with the mentions kept there as they were stored. */
  const kept = (from: number, to: number, those: readonly Placed[], by: number) => {
    let out = ''
    let at = from
    for (const m of those) {
      out += next.slice(at, m.from + by) + m.stored
      at = m.to + by
    }
    return out + next.slice(at, to)
  }
  const from = before.at(-1)?.to ?? 0
  const to = after[0] ? after[0].from + longer : next.length
  return (
    kept(0, from, before, 0) +
    linked(next.slice(from, to), links, same - from, next.length - tail - from) +
    kept(to, next.length, after, longer)
  )
}

/** `text` with each of the words in `links` that reaches into `from` to `to` a mention. */
function linked(text: string, links: ReadonlyMap<string, string>, from: number, to: number) {
  if (links.size === 0) return text
  const words = [...links.keys()].sort((a, b) => b.length - a.length)
  const literal = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const any = new RegExp(words.map(literal).join('|'), 'g')
  return text.replace(any, (w, at: number) =>
    at <= to && at + w.length >= from ? `[${asLinkWords(w)}](${links.get(w)!})` : w,
  )
}
