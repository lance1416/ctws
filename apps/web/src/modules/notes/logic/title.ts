import type { NoteResponse } from '@ctws/contracts'
import { dayNoteTitle } from '@ctws/core'
import { headingWords } from '../../../platform/editor/headingWords'
import { shortDay, ymd } from '../../../platform/time/dates'

/** What a line starts with that is not its words: a quote's, a heading's, an item's, a box. */
const LINE_MARKS = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])(?:\s+|$)(?:\[[ xX]\](?:\s+|$))?)?/

/**
 * What a note is called in a list: a day's, that day; its title; on one meeting, the meeting and that day ("Atlas
 * weekly, Oct 19"), so a series' notes are told apart; else its first line without its
 * Markdown, else what it hangs on; an empty one says so. A title of its own always wins. One whose
 * meeting was deleted keeps, after its first line, the day it was of.
 */
export function noteTitle(
  note: Pick<NoteResponse, 'title' | 'body' | 'anchor' | 'day'> &
    Partial<Pick<NoteResponse, 'heldAt'>>,
  today: string,
  zone = 'UTC',
): string {
  if (note.day) return dayNoteTitle(note.day, today)
  if (note.title) return note.title
  const a = note.anchor
  if (a?.type === 'meeting' && a.title && a.occurrenceId)
    return `${a.title}, ${shortDay(a.occurrenceId.slice(0, 10), today)}`
  const first = note.body
    .split('\n')
    .map((l) => headingWords(l.replace(LINE_MARKS, '')))
    .find((l) => l !== '')
  if (first) {
    const name = first.length > 80 ? `${first.slice(0, 79)}…` : first
    return !a && note.heldAt
      ? `${name}, ${shortDay(ymd(new Date(note.heldAt), zone), today)}`
      : name
  }
  return a?.title ? `Notes on ${a.title}` : 'Empty note'
}
