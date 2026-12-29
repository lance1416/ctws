import type { ObjectType } from '@ctws/contracts'
import { CJK } from './people/names'
import { ADDRESS, mentionLink, mentionsIn, OPEN, sentencesOf, WORDS } from './mentions'

/** One place a thing is named without being mentioned: the sentence, and where in it. */
export type Unlinked = {
  excerpt: string
  /** The name's place in `excerpt`, UTF-16 units, end exclusive. */
  start: number
  end: number
}

/** The fewest letters a Latin name is looked for with, and Han characters a Chinese one. */
const MIN_LATIN = 3
const MIN_HAN = 2

/** A name worth looking for: long enough not to turn up everywhere. */
export function findable(name: string): boolean {
  const n = name.trim()
  if (CJK.test(n)) return [...n].filter((c) => CJK.test(c)).length >= MIN_HAN
  return [...n].filter((c) => /\p{L}/u.test(c)).length >= MIN_LATIN
}

/**
 * The longest sentence given whole: in units, what the answer's contract holds, and in bytes,
 * what the key of a "not this one" can. A longer one is cut around the name.
 */
const WHOLE_UNITS = 2000
const WHOLE_BYTES = 2400
const CUT = 600

/** How long `text` is in UTF-8, each half of a surrogate pair counting two. */
const bytesOf = (text: string): number => {
  let bytes = text.length
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i)
    if (unit >= 0x80) bytes += unit < 0x800 || (unit >= 0xd800 && unit < 0xe000) ? 1 : 2
  }
  return bytes
}

/**
 * The stretch of `sentence` to show for a name at `start`: the same words for every name near
 * it, so that "not this one" holds for them together, and never half of a character.
 */
function excerptAround(sentence: string, start: number, end: number): Unlinked {
  if (sentence.length <= WHOLE_UNITS && bytesOf(sentence) <= WHOLE_BYTES)
    return { excerpt: sentence, start, end }
  const half = (at: number) => /[\uDC00-\uDFFF]/.test(sentence.charAt(at))
  let from = Math.floor(start / (CUT / 2)) * (CUT / 2)
  if (half(from)) from += 1
  let to = from + CUT - 1
  if (half(to)) to -= 1
  const excerpt = sentence.slice(from, to).trim()
  const lead = sentence.indexOf(excerpt, from)
  return { excerpt, start: start - lead, end: end - lead }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A pattern for a name: a Latin one as a whole word, whatever its case ("Atlas" not in
 * "Atlases"); a Chinese one as written, since Chinese has no spaces to make words of.
 */
function patternOf(name: string): RegExp {
  const n = name.trim()
  if (CJK.test(n)) return new RegExp(escape(n), 'gu')
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, 'giu')
}

/** Markdown links in a sentence, a mention included: a name inside one is already a link. */
const LINK = new RegExp(String.raw`${OPEN}(?:${WORDS})?\]\((?:${ADDRESS})?\)`, 'g')

/**
 * The sentences of `text` that name `target` by one of `names` without mentioning it: one an
 * occurrence, the longest name that fits there winning, none inside a link, and none in a
 * sentence that mentions the thing already.
 */
export function unlinkedIn(
  text: string,
  names: readonly string[],
  target: { type: ObjectType; id: string },
): Unlinked[] {
  const wanted = [...new Set(names.map((n) => n.trim()))]
    .filter(findable)
    .sort((a, b) => b.length - a.length)
  if (wanted.length === 0) return []
  const out: Unlinked[] = []
  for (const sentence of sentencesOf(text)) {
    const excerpt = sentence.trim()
    if (mentionsIn(excerpt).some((m) => m.type === target.type && m.id === target.id)) continue
    const taken: { start: number; end: number }[] = [...excerpt.matchAll(LINK)].map((m) => ({
      start: m.index,
      end: m.index + m[0].length,
    }))
    const found: { start: number; end: number }[] = []
    for (const name of wanted) {
      for (const m of excerpt.matchAll(patternOf(name))) {
        const span = { start: m.index, end: m.index + m[0].length }
        if (taken.some((t) => span.start < t.end && t.start < span.end)) continue
        taken.push(span)
        found.push(span)
      }
    }
    out.push(
      ...found.sort((a, b) => a.start - b.start).map((f) => excerptAround(excerpt, f.start, f.end)),
    )
  }
  return out
}

/** `text` with its one `was` made `next`; null when it is there no longer, or twice. */
function replaceOnce(text: string, was: string, next: string): string | null {
  const at = text.indexOf(was)
  if (at < 0 || text.indexOf(was, at + 1) >= 0) return null
  return `${text.slice(0, at)}${next}${text.slice(at + was.length)}`
}

/** The sentence `at` was found in, with its name made a mention; null when `at` names none. */
function linkedExcerpt(at: Unlinked, target: { type: ObjectType; id: string }): string | null {
  const words = at.excerpt.slice(at.start, at.end)
  if (words.length === 0 || words.includes('\n')) return null
  const mention = mentionLink(target.type, target.id, words)
  return `${at.excerpt.slice(0, at.start)}${mention}${at.excerpt.slice(at.end)}`
}

/**
 * `text` with the one unlinked name `at` describes turned into a mention of `target`, its words
 * as they were written. Null when that sentence, or that name in it, is no longer there: the text
 * changed since it was read.
 */
export function linkUnlinked(
  text: string,
  at: Unlinked,
  target: { type: ObjectType; id: string },
): string | null {
  const linked = linkedExcerpt(at, target)
  return linked === null ? null : replaceOnce(text, at.excerpt, linked)
}

/**
 * The way back from `linkUnlinked`: the mention it made at `at` put back to the plain words.
 * Null when that sentence with the mention in it is no longer there.
 */
export function unlinkMention(
  text: string,
  at: Unlinked,
  target: { type: ObjectType; id: string },
): string | null {
  const linked = linkedExcerpt(at, target)
  return linked === null ? null : replaceOnce(text, linked, at.excerpt)
}
