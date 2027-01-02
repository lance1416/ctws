import { TURNING } from '@ctws/contracts'
import { fromLinkWords, wordsOfLine } from '@ctws/core'

/**
 * The words around a search's match in what is written on a thing, for the line under its name:
 * Markdown read as text, on one line, starting close enough before the match for it to show on a
 * narrow screen. The end is left for the row to cut.
 */

/** A link and its words, read as `writtenMatches` reads it. */
const LINKS = /\[((?:\\.|[^[\]\\\n])*)\]\([^)\s]*\)/g

const unlinked = (text: string) => fromLinkWords(text.replace(LINKS, '$1'))

const FENCE = /^\s*(?:```|~~~)/
/** The line under a table's head. */
const RULE = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*(?::?-+:?\s*)?$/

/** As it is read, a line of it at a time; code in a block is as it is written. */
function asRead(text: string): string {
  let isCode = false
  return text
    .replace(TURNING, '')
    .split('\n')
    .map((line) => {
      if (FENCE.test(line)) {
        isCode = !isCode
        return ''
      }
      if (isCode) return line
      if (RULE.test(line)) return ''
      return wordsOfLine(/^\s*\|/.test(line) ? line.replace(/(?<!\\)\|/g, ' ') : line)
    })
    .join('\n')
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** A character two columns wide: Chinese, Japanese, Korean, full-width forms, emoji. */
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u

/** The columns the narrowest row (320) is sure to show: a match ending within them needs no cut. */
const SEEN = 34
/** The columns of text kept before a match further on. */
const LEAD = 14
/** The characters kept from the match on: more than the widest row shows. */
const TAIL = 120

const columns = (char: string) => (WIDE.test(char) ? 2 : 1)

function around(line: string, at: number, length: number): string {
  const before = Array.from(line.slice(0, at))
  const toEnd = Array.from(line.slice(0, at + length)).reduce((n, c) => n + columns(c), 0)
  let start = toEnd <= SEEN ? 0 : before.length
  for (let used = 0; start > 0; start--) {
    used += columns(before[start - 1]!)
    if (used > LEAD) break
  }
  let lead = before.slice(start).join('')
  // Not from the middle of a word, where there is a word's start to begin at.
  if (start > 0 && before[start - 1] !== ' ') {
    const space = lead.indexOf(' ')
    if (space >= 0) lead = lead.slice(space + 1)
  }
  const rest = Array.from(line.slice(at))
  const tail = rest.slice(0, TAIL).join('')
  return `${start > 0 ? '…' : ''}${lead.trimStart()}${tail}${rest.length > TAIL ? '…' : ''}`
}

/** Where a mention's `@` can stand in `query`, which is found with and without it. */
const BEFORE_NAME =
  /(?<=[^\p{L}\p{N}\p{M}])(?=[\p{L}\p{N}\p{M}])|(?<=.)(?=\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai})/gu

/** The excerpt for `query` from the first of `texts` that has it; undefined if none does. */
export function excerptFor(texts: readonly (string | null)[], query: string): string | undefined {
  const words = oneLine(query).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  const sought = new RegExp(words.replace(BEFORE_NAME, '@?'), 'iu')
  for (const text of texts) {
    if (!text) continue
    // Words searched for that are themselves marks stay as they are written.
    for (const read of [asRead, unlinked]) {
      const line = oneLine(read(text))
      const match = sought.exec(line)
      if (match) return around(line, match.index, match[0].length)
    }
  }
  return undefined
}
