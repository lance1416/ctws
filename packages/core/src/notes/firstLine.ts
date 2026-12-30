import { headingWords } from './headingWords'
import { untagged } from './lineTask'

/** What a line starts with that is not its words: a quote's, a heading's, an item's, a box. */
const LINE_MARKS = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])(?:\s+|$)(?:\[[ xX]\](?:\s+|$))?)?/

/** A line of Markdown as it reads: its words, without what it starts with or the marks in it. */
export const wordsOfLine = (line: string): string =>
  headingWords(untagged(line).replace(LINE_MARKS, ''))

/**
 * A note's first line with words in it, without its Markdown: what a note with no title is called.
 * The web and the server both name it by this.
 */
export function firstLine(markdown: string): string | undefined {
  // Line by line, so that a long note is not read past the line that names it.
  for (let at = 0; at <= markdown.length;) {
    const end = markdown.indexOf('\n', at)
    const line = markdown.slice(at, end < 0 ? undefined : end)
    const words = wordsOfLine(line)
    if (words !== '') return words
    if (end < 0) return undefined
    at = end + 1
  }
  return undefined
}
