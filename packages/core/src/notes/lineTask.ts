import { fromLinkWords, linkWords } from '../mentions'

/** What stands before a line's words: quotes, a heading's or a list's mark, and a box. */
const BEFORE = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/
/** The marks around strong, struck and code words, in pairs. */
const AROUND = /(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g
/** A task's mention at the very end of a line. */
const MADE = /\s*\[@((?:\\.|[^[\]\\])+)\]\(ctws:\/\/task\/[0-9a-fA-F-]{36}\)\s*$/

const words = (line: string) =>
  linkWords(line.replace(BEFORE, '')).replace(AROUND, '$2').replace(/\s+/g, ' ').trim()

/** A line's words, without its list mark or box, and without the mention of the task made of it. */
export function lineWords(line: string): string {
  const made = MADE.exec(line)
  const before = made && words(line.slice(0, made.index))
  return before && before === fromLinkWords(made[1]!) ? before : words(line)
}

/**
 * The title of the task a line of Markdown becomes: its words, without its list mark or box. Null
 * for a line with none, and for one that has become a task: it ends with that task's mention.
 */
export function lineTask(line: string): string | null {
  const title = words(line)
  return /[\p{L}\p{N}]/u.test(title) && lineWords(line) === title ? title : null
}
