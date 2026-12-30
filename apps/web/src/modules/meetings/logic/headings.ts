import { outlineOf } from '../../../platform/editor/outline'

/** A heading in a note's little contents: its words as they read, and where its line starts. */
export type NoteHeading = { words: string; offset: number }

/** The headings of a note, down to `###`, for the little contents in its head. */
export function headingsOf(body: string): NoteHeading[] {
  const text = body.replace(/\r\n?/g, '\n')
  return outlineOf(text)
    .filter((h) => /^ {0,3}#{1,3}\s/.test(text.slice(h.offset, h.offset + 7)))
    .map(({ words, offset }) => ({ words, offset }))
    .slice(0, 6)
}
