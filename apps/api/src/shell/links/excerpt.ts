/**
 * The words around a search's match in what is written on a thing, for the line under its name:
 * Markdown read as text, on one line, starting close enough before the match for it to show on a
 * narrow screen. The end is left for the row to cut.
 */

/** A link and its words, read as `writtenMatches` reads it. */
const LINKS = /\[((?:\\.|[^[\]\\\n])*)\]\([^)\s]*\)/g
const ESCAPED = /\\([\\[\]])/g

const unlinked = (text: string) => text.replace(LINKS, '$1').replace(ESCAPED, '$1')

/** Without the marks that lay a line out or weigh a word. */
const unmarked = (text: string) =>
  text
    .replace(/^[ \t]*(```|~~~).*$/gm, '')
    .replace(
      /^[ \t]{0,3}(#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+)/gm,
      '',
    )
    .replace(/\*\*|__|~~|`/g, '')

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

/** The excerpt for `query` from the first of `texts` that has it; undefined if none does. */
export function excerptFor(texts: readonly (string | null)[], query: string): string | undefined {
  const sought = new RegExp(oneLine(query).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'iu')
  for (const text of texts) {
    if (!text) continue
    const plain = unlinked(text)
    // Words searched for that are themselves such marks stay as they are written.
    for (const line of [oneLine(unmarked(plain)), oneLine(plain)]) {
      const match = sought.exec(line)
      if (match) return around(line, match.index, match[0].length)
    }
  }
  return undefined
}
