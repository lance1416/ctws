import { headingWords } from '../editor/headingWords'

/** What a line starts with that is not its words: a quote's, a heading's, an item's, a box. */
const LINE_MARKS = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])(?:\s+|$)(?:\[[ xX]\](?:\s+|$))?)?/

/** A note's first line with words in it, without its Markdown. */
export const firstLine = (markdown: string): string | undefined =>
  markdown
    .split('\n')
    .map((l) => headingWords(l.replace(LINE_MARKS, '')))
    .find((l) => l !== '')
