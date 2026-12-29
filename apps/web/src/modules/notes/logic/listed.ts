import { idFrom, noteFolderId, type NoteListQuery } from '@ctws/contracts'

/** The orders the notes can be in. */
export const NOTE_SORTS = [
  { id: 'edited', label: 'Last edited' },
  { id: 'title', label: 'Title' },
] as const
type NoteSort = (typeof NOTE_SORTS)[number]['id']

/** What the list of notes is narrowed to and ordered by, as the address keeps it. */
export type Listed = {
  folder: string | null
  pinned: boolean
  onThing: boolean
  sort: NoteSort
}

export const listedOf = (params: URLSearchParams): Listed => ({
  folder: params.get('folder'),
  pinned: params.has('pinned'),
  onThing: params.has('onThing'),
  sort: params.get('sort') === 'title' ? 'title' : 'edited',
})

export const isFiltered = (l: Listed) => l.folder !== null || l.pinned || l.onThing

export const listQuery = (
  l: Listed,
  text: string,
): Omit<NoteListQuery, 'cursor' | 'limit' | 'anchor'> => ({
  sort: l.sort,
  ...(text ? { q: text } : {}),
  ...(l.folder ? { folderId: idFrom(noteFolderId, l.folder) } : {}),
  ...(l.pinned ? { pinned: 'true' as const } : {}),
  ...(l.onThing ? { onThing: 'true' as const } : {}),
})
