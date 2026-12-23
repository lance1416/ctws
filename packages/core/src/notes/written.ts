import { ends, paired } from './pairs'

/** With one kind of line ends. */
const plain = (text: string) => text.replace(/\r\n?/g, '\n')
/** Without the line ends after the last words too. */
const trimmed = (text: string) => plain(text).replace(/\n+$/, '')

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
const WORDS = new RegExp(`(?:(?![${LONE}])[\\p{L}\\p{N}\\p{M}_])+|[\\s\\S]`, 'gu')
const wordsOf = (text: string): string[] => text.match(WORDS) ?? []
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Characters of the one text that went, and what came for them. */
type Hunk = { from: number; to: number; put: string }

/** What makes one text the other, by the pieces `split` gives. */
function hunks(was: string, now: string, split: (text: string) => string[]): Hunk[] {
  const [a, b] = [split(was), split(now)]
  const { front, back } = ends(a, b)
  const found: Hunk[] = []
  let at = a.slice(0, front).join('').length
  let isOpen = false
  for (const [old, next] of paired(
    a.slice(front, a.length - back),
    b.slice(front, b.length - back),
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
const changes = (was: string, now: string): Hunk[] =>
  hunks(was, now, linesOf).flatMap(({ from, to, put }) =>
    phrases(was.slice(from, to), hunks(was.slice(from, to), put, wordsOf)).map((h) => ({
      ...h,
      from: from + h.from,
      to: from + h.to,
    })),
  )

/** Whether a word goes on from the one text into the other. */
const isOneWord = (one: string, two: string) =>
  /[\p{L}\p{N}]$/u.test(one) && /^[\p{L}\p{N}]/u.test(two)

/** Whether `long` is `short` and more after it: the same words, sent again or gone on with. */
const goesOn = (long: string, short: string) =>
  long.startsWith(short) && !isOneWord(short, long.slice(short.length))

/** Two texts put in at one place: the one that goes on its line first, and two words apart. */
function both(mine: string, theirs: string): string {
  if (goesOn(mine, theirs)) return mine
  if (goesOn(theirs, mine)) return theirs
  const [one, two] = /^\n/.test(mine) && !/^\n/.test(theirs) ? [theirs, mine] : [mine, theirs]
  return one + (isOneWord(one, two) ? ' ' : '') + two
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
  const every = [...mine, ...others]
  const places = [...new Set([0, before.length, ...every.flatMap((h) => [h.from, h.to])])]
  places.sort((a, b) => a - b)
  const putAt = (of: Hunk[], at: number) => of.find((h) => h.from === at)?.put ?? ''
  let text = ''
  places.forEach((at, i) => {
    const next = places[i + 1] ?? at
    text += both(putAt(mine, at), putAt(others, at))
    if (!every.some((h) => h.from <= at && h.to >= next)) text += before.slice(at, next)
  })
  return after.trim() === '' ? text.replace(/^\n+|\n+$/g, '') : text
}

/** What one writer put in a text when last it said all its words, and whether that began it. */
export type OwnPart = { words: string; made: boolean }

/** Where whole lines of `text` are `words`, the last such place, or -1. */
export function linesAt(text: string, words: string): number {
  const own = trimmed(words)
  return own === '' ? -1 : `\n${trimmed(text)}\n`.lastIndexOf(`\n${own}\n`)
}

/**
 * `text` with `words` in the place of their writer's own `part`, or under it, a blank line between,
 * where that part is not to be found: nothing else of it is changed. Null for no change.
 */
export function withPart(text: string, words: string, part: OwnPart | null): string | null {
  const [body, mine, was] = [trimmed(text), trimmed(words), trimmed(part?.words ?? '')]
  // Put in once already, whatever has been written there since.
  if (part && mine === was) return null
  if (part?.made) return carry(body, was, mine)
  const at = linesAt(body, was)
  if (at >= 0) {
    const around = [body.slice(0, at), body.slice(at + was.length)]
    if (mine !== '') return around.join(mine)
    return around
      .map((t) => t.replace(/^\n+|\n+$/g, ''))
      .filter(Boolean)
      .join('\n\n')
  }
  if (mine.trim() === '' || (!part && linesAt(body, mine) >= 0)) return null
  return body.trim() === '' ? words : `${body}\n\n${words}`
}
