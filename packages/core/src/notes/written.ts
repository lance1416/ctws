import { aligned, type Link } from './align'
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

/** The words of a text, without what is between them, and the line that each is in. */
function wordsByLine(text: string): { words: string[]; lines: number[] } {
  const [words, lines]: [string[], number[]] = [[], []]
  let line = 0
  for (const token of wordsOf(text)) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      words.push(token)
      lines.push(line)
    }
    if (token.endsWith('\n')) line++
  }
  return { words, lines }
}

/** The lines of `old` and `put` that a word kept from the one to the other joins. */
function links(old: string, put: string): Link[] {
  const [a, b] = [wordsByLine(old), wordsByLine(put)]
  const { front, back } = ends(a.words, b.words)
  const [ofA, ofB] = [a.words.length - back, b.words.length - back]
  const pairs = paired(a.words.slice(front, ofA), b.words.slice(front, ofB), effort())
  const found: Link[] = []
  let [i, j] = [0, 0]
  const kept = () => found.push([a.lines[i]!, b.lines[j]!])
  for (; i < front; i++, j++) kept()
  for (const [one, two] of pairs) {
    if (one !== undefined && two !== undefined) kept()
    if (one !== undefined) i++
    if (two !== undefined) j++
  }
  for (; i < a.words.length; i++, j++) kept()
  return found
}

/** What one stretch of lines became, by words; lines added or taken away, whole. */
function within(old: string, put: string, at: number, spent: Effort): Hunk[] {
  if (old === '' || put === '') return [{ from: at, to: at + old.length, put }]
  return phrases(old, hunks(old, put, wordsOf, spent)).map((h) => ({
    ...h,
    from: at + h.from,
    to: at + h.to,
  }))
}

/**
 * A line taken from or added among lines the same as it is the last of them, so that two writers
 * who do the one thing are seen to.
 */
function settled(was: string, found: Hunk[]): Hunk[] {
  const lineAt = (at: number) => was.slice(at, was.indexOf('\n', at) + 1)
  return found.map((h, i) => {
    let { from, to, put } = h
    const next = found[i + 1]?.from ?? was.length
    if (from > 0 && was[from - 1] !== '\n') return h
    // Taken away whole, or added whole.
    const isTaken = put === '' && was[to - 1] === '\n'
    if (!isTaken && !(from === to && put.endsWith('\n'))) return h
    for (;;) {
      const line = lineAt(to)
      const first = isTaken ? lineAt(from) : put.slice(0, put.indexOf('\n') + 1)
      if (line === '' || line !== first || to + line.length > next) return { from, to, put }
      from += line.length
      to += line.length
      if (!isTaken) put = put.slice(line.length) + line
    }
  })
}

/**
 * By lines, each changed line with what it became, and by words within them, so that no change
 * to one line reaches into another. Words put in at one place are one hunk.
 */
function changes(was: string, now: string): Hunk[] {
  const spent = effort()
  const found: Hunk[] = []
  for (const block of hunks(was, now, linesOf, spent)) {
    const [old, put] = [linesOf(was.slice(block.from, block.to)), linesOf(block.put)]
    let at = block.from
    const kept = links(was.slice(block.from, block.to), block.put)
    for (const { i0, i1, j0, j1, isWhole } of aligned(old, put, kept)) {
      const [lines, got] = [old.slice(i0, i1).join(''), put.slice(j0, j1).join('')]
      const hunk = { from: at, to: at + lines.length, put: got }
      for (const h of isWhole ? [hunk] : within(lines, got, at, spent)) {
        const last = found.at(-1)
        // Both at one place, with nothing taken: a line added and the words that begin the next.
        if (last && last.from === last.to && h.from === h.to && h.from === last.to)
          last.put += h.put
        else found.push(h)
      }
      at += lines.length
    }
  }
  return settled(was, found)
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

/**
 * Whether `long` is `short` and more after it: the same words, sent again or gone on with. Line
 * ends alone are not words that another writing has.
 */
function goesOn(long: string, short: string): boolean {
  if (long === short) return true
  const [all, part] = [trimmed(long), trimmed(short)]
  return part !== '' && all.startsWith(part) && !isOneWord(part, all.slice(part.length))
}

/**
 * A part of a merged text: its words, the stretch of the common text it stands for, and whose it
 * is, `was` for the common text's own.
 */
type Piece = {
  text: string
  from: number
  to: number
  side: 'was' | 'mine' | 'theirs'
}

/**
 * What goes between two parts so that their words stay apart and a block stays one. Nothing where
 * the one writer had them side by side. `gone` is what the common text had between them.
 */
function seam(one: Piece, two: Piece, gone: string): string {
  const isTwoWriters = one.side !== 'was' && two.side !== 'was' && one.side !== two.side
  if (!isTwoWriters && one.to === two.from) return ''
  const [last, first] = [one.text.at(-1)!, two.text[0]!]
  if (last === '\n') return ''
  // A line whose end the other took away, written in by this one, is a line still.
  // Not so where what follows is the common text's own line end.
  if (gone.includes('\n') && !(two.side === 'was' && first === '\n')) return '\n'
  if (first === '\n') return ''
  const lastLine = one.text.slice(one.text.lastIndexOf('\n') + 1)
  const isBlock = BLOCK.test(two.text) || ALONE_ON_ITS_LINE.test(lastLine)
  if (isTwoWriters && isBlock) return '\n'
  if (/\s/.test(last) || /\s/.test(first)) return ''
  if (isOneWord(one.text, two.text)) return ' '
  return isTwoWriters && /[.,;:!?]/.test(last) && HEAD.test(two.text) ? ' ' : ''
}

/**
 * Which of two parts put in at one place comes first. Before the words of a line, whole lines go
 * before words that begin it; else what goes on the line goes before what starts a new one.
 */
function inOrder(mine: Piece, theirs: Piece, isBeforeWords: boolean): Piece[] {
  const [ends1, ends2] = [mine.text.endsWith('\n'), theirs.text.endsWith('\n')]
  if (isBeforeWords && ends1 !== ends2) return ends1 ? [mine, theirs] : [theirs, mine]
  const isLate = mine.text.startsWith('\n') && !theirs.text.startsWith('\n')
  return isLate ? [theirs, mine] : [mine, theirs]
}

/**
 * What the two put in at `at`, in order: what was added there before what was written over what
 * followed, and once where the one says what the other says and more.
 */
function putAt(at: number, mine: Hunk[], theirs: Hunk[], isBeforeWords: boolean): Piece[] {
  const pieces = (of: Hunk[], side: 'mine' | 'theirs') =>
    of.filter((h) => h.put !== '').map((h) => ({ text: h.put, from: at, to: h.to, side }))
  const [m, t] = [pieces(mine, 'mine'), pieces(theirs, 'theirs')]
  const said = (of: Piece[]) => of.map((p) => p.text).join('')
  if (m.length === 0 || t.length === 0) return [...m, ...t]
  if (goesOn(said(m), said(t))) return m
  if (goesOn(said(t), said(m))) return t
  const kind = (of: Piece[], isAdded: boolean) => of.find((p) => (p.to === at) === isAdded)
  return [true, false].flatMap((isAdded) => {
    const [one, two] = [kind(m, isAdded), kind(t, isAdded)]
    if (!one || !two) return [one ?? two].filter((p) => p !== undefined)
    if (goesOn(one.text, two.text)) return [one]
    if (goesOn(two.text, one.text)) return [two]
    return inOrder(one, two, isBeforeWords)
  })
}

/** By where each begins: what a side put in there with nothing taken, and what it wrote over. */
function byPlace(found: Hunk[]): Map<number, Hunk[]> {
  const places = new Map<number, Hunk[]>()
  for (const h of found) places.set(h.from, [...(places.get(h.from) ?? []), h])
  return places
}

/**
 * What was written from `was` to `now`, written in `theirs`, which was written from `was` too: all
 * that either put in is there, in the order its writer had it, and only what `was` had can go.
 */
export function carry(theirs: string, was: string, now: string): string {
  const [all, before, after] = [plain(theirs), plain(was), plain(now)]
  if (all === before) return now
  if (after === before || all === after) return theirs
  // Two writings where there was no text: each whole, a blank line between.
  if (before === '') {
    if (goesOn(after, all)) return now
    if (goesOn(all, after)) return theirs
    return [bare(after), bare(all)].filter(Boolean).join('\n\n')
  }
  // With a line end after each, the last line is a line as the others are. No text has no line.
  const lined = (t: string) => (t === '' ? '' : `${t}\n`)
  const common = `${before}\n`
  const [mine, others] = [changes(common, lined(after)), changes(common, lined(all))]
  const places = [
    ...new Set([0, common.length, ...[...mine, ...others].flatMap((h) => [h.from, h.to])]),
  ].sort((a, b) => a - b)
  const [mineAt, othersAt] = [byPlace(mine), byPlace(others)]
  const parts: string[] = []
  let last: Piece | undefined
  const add = (piece: Piece) => {
    if (last) parts.push(seam(last, piece, common.slice(last.to, piece.from)))
    parts.push(piece.text)
    last = piece
  }
  const beginsLine = (at: number) => at === 0 || common[at - 1] === '\n'
  /** The end of the furthest stretch that either has written over, of those begun by now. */
  let gone = 0
  places.forEach((at, i) => {
    const [m, t] = [mineAt.get(at) ?? [], othersAt.get(at) ?? []]
    putAt(at, m, t, beginsLine(at) && common[at] !== '\n').forEach(add)
    for (const h of [...m, ...t]) gone = Math.max(gone, h.to)
    const next = places[i + 1] ?? at
    if (next > at && gone <= at)
      add({ text: common.slice(at, next), from: at, to: next, side: 'was' })
  })
  const text = parts.join('').replace(/\n$/, '')
  return after.trim() === '' ? bare(text) : text
}

/** A word, not a mark. */
const LETTERED = /[\p{L}\p{N}]/u
/** More than the words any note has: one that `theirs` lacks outweighs all that it has besides. */
const MISSING = 1e6
/** And a word to be dropped outweighs any number of those. */
const LOSS = 1e12

/** How often each word and mark is in a text, the spaces between them apart. */
function counted(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const word of wordsOf(plain(text)))
    if (word !== ' ' && word !== '\t') counts.set(word, (counts.get(word) ?? 0) + 1)
  return counts
}

/**
 * Which of `had`, texts a writer may have left in `theirs`, it most likely did: the one that is
 * `theirs`, else the one that leaves the least to other writers. Before all else, one with a word
 * that the writer still has in `mine` and `theirs` has not is passed over: carried from it, that
 * word would be dropped. The first of equals.
 */
function likeliest(theirs: string, had: readonly string[], mine: string): number {
  if (had.length < 2) return 0
  const exact = had.findIndex((text) => trimmed(text) === trimmed(theirs))
  if (exact >= 0) return exact
  const [there, kept] = [counted(theirs), counted(mine)]
  let [best, least] = [0, Infinity]
  had.forEach((text, n) => {
    const words = counted(text)
    let cost = 0
    for (const [word, times] of words) {
      const has = there.get(word) ?? 0
      cost += (LETTERED.test(word) ? MISSING : 1) * Math.max(0, times - has)
      if (LETTERED.test(word))
        cost += LOSS * Math.max(0, Math.min(times, kept.get(word) ?? 0) - has)
    }
    for (const [word, times] of there) cost += Math.max(0, times - (words.get(word) ?? 0))
    if (cost < least) [best, least] = [n, cost]
  })
  return best
}

/**
 * `theirs`, with what was written to make `body`: from the text that this editor's `last` save
 * left, where `from` tells it, or else the one it last read. Where the last save is not known,
 * from whichever of the texts in `from` `theirs` was most likely written from.
 */
export function carryFrom(
  theirs: string,
  body: string,
  from: readonly (TextChange & { save: number | null })[] = [],
  last?: number,
): string {
  const told =
    last === undefined
      ? undefined
      : (from.find((f) => f.save === last) ?? from.find((f) => f.save === null))
  const had = (told ? [told] : from).map((f) => textBefore(body, f))
  return had.length === 0 ? body : carry(theirs, had[likeliest(theirs, had, body)]!, body)
}

/** Whether `words` are the last block of `text`: so they are as put under what was there. */
function closes(text: string, words: string): boolean {
  const [all, own] = [trimmed(text), trimmed(words)]
  return own !== '' && (all === own || all.endsWith(`\n\n${own}`))
}

/**
 * Which of `sent`, what a writer may have put in `theirs` with no answer, oldest first, is its own
 * part of it, where that is not remembered: of a note it made, the one `theirs` was most likely
 * written from; of another's, the latest that still ends it. Null where none is to be told.
 */
export function partIn(
  theirs: string,
  sent: readonly string[],
  mine: string,
  isMade: boolean,
): string | null {
  if (!isMade) return sent.findLast((words) => closes(theirs, words)) ?? null
  const had = ['', ...sent]
  return had[likeliest(theirs, had, mine)] || null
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
