import { NOTE_ANCHOR_TYPES, type NoteAnchor, OBJECT_TYPES, type ObjectType } from '@ctws/contracts'

export type Hung = { type: ObjectType; id: string }

/** The address a note on a thing is begun at. */
export const newNoteOn = ({ type, id }: Hung) => `/notes/new?on=${type}:${id}`

/** The thing an address says a new note is on. */
export function hungIn(on: string | null): Hung | null {
  const [kind, id] = on?.split(':') ?? []
  const type = OBJECT_TYPES.find((t) => t === kind)
  return type && id ? { type, id } : null
}

/**
 * What a note keeps as the one thing it is on; it is linked to a thing of another kind, and to a
 * meeting, whose own notes are each of one time it was held.
 */
export function anchorOf({ type, id }: Hung): NoteAnchor | null {
  if (type === 'meeting') return null
  const kind = NOTE_ANCHOR_TYPES.find((t) => t === type)
  return kind ? { type: kind, id: id as NoteAnchor['id'] } : null
}
