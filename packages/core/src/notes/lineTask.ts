import { fromLinkWords, linkWords } from '../mentions'

/** What stands before a line's words: quotes, a heading's or a list's mark, and a box. */
const BEFORE = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/
/** The marks around strong, struck and code words, in pairs. */
const AROUND = /(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/g
/** A task's mention at the very end of a line. */
const MADE = /\s*\[@((?:\\.|[^[\]\\])+)\]\(ctws:\/\/task\/([0-9a-fA-F-]{36})\)\s*$/

const words = (line: string) =>
  linkWords(line.replace(BEFORE, '')).replace(AROUND, '$2').replace(/\s+/g, ' ').trim()

/**
 * The task a line ends with, tagged on it: its id, the name it was mentioned by, and the line's own
 * words before it. Null for a line without one, and for one that is nothing but the mention.
 */
export function taskTag(line: string): { id: string; name: string; line: string } | null {
  const made = MADE.exec(line)
  // The space after a box is the mark's: with it taken, `- [ ]` would be words.
  const before = made && words(`${line.slice(0, made.index)} `)
  return before ? { id: made[2]!.toLowerCase(), name: fromLinkWords(made[1]!), line: before } : null
}

/** A line without the tag of its task, where that only says the line's words again. */
export function untagged(line: string): string {
  const tag = taskTag(line)
  return tag && tag.line === tag.name ? line.replace(MADE, '') : line
}

/** A line's words, without its list mark or box, and without the mention of the task made of it. */
export const lineWords = (line: string): string => words(untagged(line))

/**
 * The title of the task a line of Markdown becomes: its words, without its list mark or box. Null
 * for a line with none, and for one that has become a task: it ends with that task's mention.
 */
export function lineTask(line: string): string | null {
  const title = words(line)
  return /[\p{L}\p{N}]/u.test(title) && lineWords(line) === title ? title : null
}
