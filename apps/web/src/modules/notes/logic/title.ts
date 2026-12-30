import type { NoteResponse } from '@ctws/contracts'
import { dayNoteTitle } from '@ctws/core'
import { firstLine } from '../../../platform/notes/firstLine'
import { shortDay, ymd } from '../../../platform/time/dates'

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
  const first = firstLine(note.body)
  if (first) {
    const name = first.length > 80 ? `${first.slice(0, 79)}…` : first
    return !a && note.heldAt
      ? `${name}, ${shortDay(ymd(new Date(note.heldAt), zone), today)}`
      : name
  }
  return a?.title ? `Notes on ${a.title}` : 'Empty note'
}
