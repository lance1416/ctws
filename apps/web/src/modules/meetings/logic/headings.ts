import { outlineOf } from '../../../platform/editor/outline'

/** A heading in a note's little contents: its words as they read, and its line, from 1. */
export type NoteHeading = { words: string; line: number }

/** The headings of a note, down to `###`, for the little contents in its block's head. */
export function headingsOf(body: string): NoteHeading[] {
  const text = body.replace(/\r\n?/g, '\n')
  return outlineOf(text)
    .filter((h) => /^ {0,3}#{1,3}\s/.test(text.slice(h.offset, h.offset + 7)))
    .map((h) => ({ words: h.words, line: text.slice(0, h.offset).split('\n').length }))
    .slice(0, 6)
}
