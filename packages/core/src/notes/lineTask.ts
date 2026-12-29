import { fromLinkWords, linkWords } from '../mentions'

/** What stands before a line's words: quotes, a heading's or a list's mark, and a box. */
const BEFORE = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/
/** The marks around strong, struck and code words, in pairs. */
const AROUND = /(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g
/** A task's mention at the very end of a line. */
const MADE = /\s*\[@((?:\\.|[^[\]\\])+)\]\(ctws:\/\/task\/[0-9a-fA-F-]{36}\)\s*$/

const words = (line: string) =>
  linkWords(line.replace(BEFORE, '')).replace(AROUND, '$2').replace(/\s+/g, ' ').trim()

/**
 * The title of the task a line of Markdown becomes: its words, without its list mark or box. Null
 * for a line with none, and for one that has become a task: it ends with that task's mention.
 */
export function lineTask(line: string): string | null {
  const title = words(line)
  if (title === '' || !/[\p{L}\p{N}]/u.test(title)) return null
  const made = MADE.exec(line)
  if (made && words(line.slice(0, made.index)) === fromLinkWords(made[1]!)) return null
  return title
}
