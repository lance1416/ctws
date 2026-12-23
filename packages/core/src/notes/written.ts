import { type Effort, effort, ends, paired } from './pairs'

/** With one kind of line ends. */
const plain = (text: string) => text.replace(/\r\n?/g, '\n')
// Counted rather than matched: a pattern such as `\n+$` is quadratic in a long run of line ends.
/** Without the line ends after the last words too. */
function trimmed(text: string): string {
  const all = plain(text)
  let end = all.length
  while (all[end - 1] === '\n') end--
  return all.slice(0, end)
}
/** The line ends after the last words. */
const tail = (text: string) => plain(text).slice(trimmed(text).length)
/** Without those before the first words either. */
function bare(text: string): string {
  const cut = trimmed(text)
  let start = 0
  while (cut[start] === '\n') start++
  return cut.slice(start)
}

/** The one change from a text to another: `taken`, which was at `at`, has `put` characters for it. */
export type TextChange = { at: number; taken: string; put: number }

export function textChange(was: string, now: string): TextChange {
  const base = plain(was)
  const { front, back } = ends(base, now)
  return {
    at: front,
    taken: base.slice(front, base.length - back),
    put: now.length - front - back,
  }
}

/** The text that `now` was written from. */
export const textBefore = (now: string, { at, taken, put }: TextChange): string =>
  now.slice(0, at) + taken + now.slice(at + put)

/** Words, each letter of a script that writes none apart, and every other character alone. */
const LONE = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}'
// Then a flag, and a character with what is joined on to it: an accent, a skin tone, another emoji.
const WORDS = new RegExp(
  `(?:(?![${LONE}])[\\p{L}\\p{N}\\p{M}_])+|\\p{Regional_Indicator}{2}|` +
    `[\\s\\S](?:[\\p{M}\\u{1F3FB}-\\u{1F3FF}]|\\u200D[\\s\\S])*`,
  'gu',
)
const wordsOf = (text: string): string[] => text.match(WORDS) ?? []
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Characters of the one text that went, and what came for them. */
type Hunk = { from: number; to: number; put: string }

/** What makes one text the other, by the pieces `split` gives. */
function hunks(was: string, now: string, split: (text: string) => string[], spent: Effort): Hunk[] {
  const [a, b] = [split(was), split(now)]
  const { front, back } = ends(a, b)
  const found: Hunk[] = []
  let at = a.slice(0, front).join('').length
  let isOpen = false
  for (const [old, next] of paired(
    a.slice(front, a.length - back),
    b.slice(front, b.length - back),
    spent,
  )) {
    const isSame = old !== undefined && next !== undefined
    if (!isSame && !isOpen) found.push({ from: at, to: at, put: '' })
    isOpen = !isSame
    at += old?.length ?? 0
    if (isSame) continue
    found.at(-1)!.to = at
    found.at(-1)!.put += next ?? ''
  }
  return found
}

/** Those with only a space between as one, so that a phrase written over stays whole. */
function phrases(was: string, found: Hunk[]): Hunk[] {
  const out: Hunk[] = []
  for (const h of found) {
    const before = out.at(-1)
    const gap = before && was.slice(before.to, h.from)
    if (gap && /^[ \t]+$/.test(gap))
      out.splice(-1, 1, { from: before.from, to: h.to, put: before.put + gap + h.put })
    else out.push(h)
  }
  return out
}

/** By lines, and by words in the lines that changed. */
function changes(was: string, now: string): Hunk[] {
  const spent = effort()
  return hunks(was, now, linesOf, spent).flatMap(({ from, to, put }) => {
    const old = was.slice(from, to)
    return phrases(old, hunks(old, put, wordsOf, spent)).map((h) => ({
      ...h,
      from: from + h.from,
      to: from + h.to,
    }))
  })
}

// A letter or digit of a script that puts spaces between its words, at an end of a text.
const HEAD = new RegExp(`^(?![${LONE}])[\\p{L}\\p{N}]`, 'u')
const TAIL = new RegExp(`(?![${LONE}])[\\p{L}\\p{N}]\\p{M}*$`, 'u')
/** What begins a block of Markdown, which is one only at the start of a line. */
const BLOCK = /^(?:#{1,6} |[-*+] |\d{1,9}[.)] |> |```|\|)/
/** A line that takes no words after it: a heading, a fence, a row of a table. */
const ALONE_ON_ITS_LINE = /^(?:#{1,6} |```|\|)/

/** Whether a word goes on from the one text into the other. */
const isOneWord = (one: string, two: string) => TAIL.test(one.slice(-8)) && HEAD.test(two)

/** Whether `long` is `short` and more after it: the same words, sent again or gone on with. */
const goesOn = (long: string, short: string) =>
  long.startsWith(short) && !isOneWord(short, long.slice(short.length))

/**
 * A part of a merged text: its words, the stretch of the common text it stands for, and whose it
 * is, `was` for the common text's own. `to` is -1 where nothing says what follows it.
 */
type Piece = { text: string; from: number; to: number; side: 'was' | 'mine' | 'theirs' | 'both' }

/**
 * What goes between two parts so that their words stay apart and a block stays one. Nothing where
 * the one writer had them side by side.
 */
function seam(one: Piece, two: Piece): string {
  const isTwoWriters = one.side !== 'was' && two.side !== 'was' && one.side !== two.side
  if (!isTwoWriters && one.to === two.from) return ''
  const [last, first] = [one.text.at(-1)!, two.text[0]!]
  if (last === '\n' || first === '\n') return ''
  const lastLine = one.text.slice(one.text.lastIndexOf('\n') + 1)
  const isBlock = BLOCK.test(two.text) || ALONE_ON_ITS_LINE.test(lastLine)
  if (isTwoWriters && isBlock) return '\n'
  if (/\s/.test(last) || /\s/.test(first)) return ''
  if (isOneWord(one.text, two.text)) return ' '
  return isTwoWriters && /[.,;:!?]/.test(last) && HEAD.test(two.text) ? ' ' : ''
}

/**
 * Two texts put in at one place: the one that goes on its line first, and each kept apart. Where
 * there was no text at all, they are two writings, a blank line between.
 */
function both(mine: Piece, theirs: Piece, isFirstWords: boolean): Piece {
  const to = mine.to === theirs.to ? mine.to : -1
  const whole = (text: string): Piece => ({ text, from: mine.from, to, side: 'both' })
  if (goesOn(mine.text, theirs.text)) return whole(mine.text)
  if (goesOn(theirs.text, mine.text)) return whole(theirs.text)
  const [one, two] =
    mine.text.startsWith('\n') && !theirs.text.startsWith('\n') ? [theirs, mine] : [mine, theirs]
  const between = isFirstWords
    ? '\n'.repeat(Math.max(0, 2 - (one.text.endsWith('\n') ? 1 : 0)))
    : seam(one, two)
  return whole(one.text + between + two.text)
}

/**
 * What was written from `was` to `now`, written in `theirs`, which was written from `was` too: all
 * that either put in is there, and only what `was` had can go.
 */
export function carry(theirs: string, was: string, now: string): string {
  const [all, before, after] = [plain(theirs), plain(was), plain(now)]
  if (all === before) return now
  if (after === before || all === after) return theirs
  const [mine, others] = [changes(before, after), changes(before, all)]
  const places = [
    ...new Set([0, before.length, ...[...mine, ...others].flatMap((h) => [h.from, h.to])]),
  ].sort((a, b) => a - b)
  const [mineAt, othersAt] = [mine, others].map((of) => new Map(of.map((h) => [h.from, h])))
  const parts: string[] = []
  let last: Piece | undefined
  const add = (piece: Piece) => {
    if (piece.text === '') return
    if (last) parts.push(seam(last, piece))
    parts.push(piece.text)
    last = piece
  }
  /** The end of the furthest stretch that either has written over, of those begun by now. */
  let gone = 0
  places.forEach((at, i) => {
    const [m, t] = [mineAt!.get(at), othersAt!.get(at)]
    const of = (h: Hunk, side: 'mine' | 'theirs'): Piece => ({
      text: h.put,
      from: at,
      to: h.to,
      side,
    })
    if (m?.put && t?.put) add(both(of(m, 'mine'), of(t, 'theirs'), before === ''))
    else if (m?.put) add(of(m, 'mine'))
    else if (t?.put) add(of(t, 'theirs'))
    gone = Math.max(gone, m?.to ?? 0, t?.to ?? 0)
    const next = places[i + 1] ?? at
    if (next > at && gone <= at)
      add({ text: before.slice(at, next), from: at, to: next, side: 'was' })
  })
  const text = parts.join('')
  return after.trim() === '' ? bare(text) : text
}

/** What one writer put in a text when last it said all its words, and whether that began it. */
export type OwnPart = { words: string; made: boolean }

/** Where whole lines of `text` are `words`, the last such place, or -1. */
export function linesAt(text: string, words: string): number {
  const own = trimmed(words)
  if (own === '') return -1
  const [lines, wanted] = [trimmed(text).split('\n'), own.split('\n')]
  // Line by line, never going back over `lines` (Knuth, Morris and Pratt).
  const back = [0]
  const matched = (n: number, line: string) => {
    while (n > 0 && line !== wanted[n]) n = back[n - 1]!
    return line === wanted[n] ? n + 1 : 0
  }
  for (let i = 1; i < wanted.length; i++) back.push(matched(back[i - 1]!, wanted[i]!))
  let [n, found] = [0, -1]
  for (let i = 0; i < lines.length; i++) {
    n = matched(n, lines[i]!)
    if (n === wanted.length) {
      found = i - n + 1
      n = back[n - 1]!
    }
  }
  return found < 0 ? -1 : lines.slice(0, found).reduce((at, line) => at + line.length + 1, 0)
}

/**
 * `text` with `words` in the place of their writer's own `part`, or under it, a blank line between,
 * where that part is not to be found: nothing else of it is changed. Null for no change. Where the
 * writer's words end the text, their last line ends are kept, so a line just begun stays.
 */
export function withPart(text: string, words: string, part: OwnPart | null): string | null {
  // Put in once already, whatever has been written there since.
  if (part && plain(words) === plain(part.words)) return null
  const [body, mine, was] = [trimmed(text), trimmed(words), trimmed(part?.words ?? '')]
  const isLast = was !== '' && (body === was || body.endsWith(`\n${was}`))
  /** `merged`, ending as its writer's words do where those are its end, else as `text` did. */
  const ended = (merged: string) => merged + tail(isLast ? words : text)
  // Only the line ends differ.
  if (part && mine === was) return isLast ? ended(body) : null
  if (part?.made) return ended(carry(body, was, mine))
  const at = linesAt(body, was)
  if (at >= 0) {
    const around = [body.slice(0, at), body.slice(at + was.length)]
    if (mine !== '') return ended(around.join(mine))
    return around.map(bare).filter(Boolean).join('\n\n')
  }
  if (mine.trim() === '' || (!part && linesAt(body, mine) >= 0)) return null
  return body.trim() === '' ? words : `${body}\n\n${words}`
}
