import type { NoteId, WorkspaceId } from '@ctws/contracts'
import type { OwnPart } from '@ctws/core'
import { held } from '../../platform/held'

/** What a first write put in a note when last it was carried out, and whether that made the note. */
export type Part = OwnPart & { title: string | null }

/** As long as a page left open may take to send it again. */
const MS = 24 * 3_600_000
/** Characters of one account's, and of all together. */
const ROOM = { each: 5_000_000, all: 20_000_000 }

/**
 * The words of first writes that a page may send again, its answer lost. They are kept in this
 * process only, never stored beside the note, and go after a day or with the note. Forgotten, a
 * write sent again adds its words under and replaces none (`partOf`).
 */
export function firstWrites(clock: () => Date) {
  const parts = held<Part>(clock, { ms: MS, ...ROOM }, (p) => p.words.length + 100)
  /** The creates that have a part in each note, so that they go with it. */
  const writers = held<Set<NoteId>>(clock, { ms: MS, each: 1000, all: 10_000 })
  const key = (note: NoteId, create: NoteId) => `${note}/${create}`

  return {
    get: (account: WorkspaceId, note: NoteId, create: NoteId) =>
      parts.get(account, key(note, create)),
    put(account: WorkspaceId, note: NoteId, create: NoteId, part: Part): void {
      parts.put(account, key(note, create), part)
      writers.put(account, note, (writers.get(account, note) ?? new Set()).add(create))
    },
    forget(account: WorkspaceId, note: NoteId): void {
      for (const create of writers.get(account, note) ?? []) parts.drop(account, key(note, create))
      writers.drop(account, note)
    },
  }
}
export type FirstWrites = ReturnType<typeof firstWrites>
