import {
  api,
  idFrom,
  type CreateNoteBody,
  type NoteFolderId,
  type NoteFolderPatch,
  type NoteFolderResponse,
  noteId,
  type NoteId,
  type NoteListQuery,
  type NoteResponse,
  type PutDayNoteBody,
  type UpdateNoteBody,
} from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import type { MakeOnce } from '../../platform/forms/saves'
import { call, type CallOptions, everyPage } from '../../platform/http/api'
import { listPages } from '../../shell/lists'

/** This module's query keys. Every one starts with `'notes'`, so `all` reaches each of them. */
export const noteKeys = {
  all: ['notes'] as const,
  list: ['notes', 'list'] as const,
  pages: ['notes', 'list', 'pages'] as const,
  folders: ['notes', 'folders'] as const,
}

/** A day's own note, or null while nothing is written of it. */
export const dayNoteQuery = (day: string) =>
  queryOptions({
    queryKey: ['notes', 'day', day] as const,
    queryFn: async ({ signal }) =>
      (await call(api.notes.day, { params: { day } }, { signal })).note,
  })

/**
 * Writes a day's note; blank, it is taken away, and the answer is null. `id` comes from a page
 * that knows of no note for the day.
 */
export const putDayNote = async (day: string, body: PutDayNoteBody, options?: CallOptions) =>
  (await call(api.notes.putDay, { params: { day }, body }, options)).note

/** The days with a note of their own, for the calendar. */
export const dayNotesQuery = (range: { from: string; to: string }) =>
  queryOptions({
    queryKey: ['notes', 'calendar', range.from, range.to] as const,
    queryFn: async ({ signal }) =>
      (await call(api.notes.calendar, { query: { view: 'calendar', ...range } }, { signal }))
        .entries,
  })

/** Every note, the latest edited first. */
export const notesQuery = () =>
  queryOptions({
    queryKey: noteKeys.list,
    queryFn: async ({ signal }) =>
      (
        await everyPage((cursor) => call(api.notes.list, { query: { cursor } }, { signal }), signal)
      ).flatMap((p) => p.notes),
  })

/** The notes the search and the filters leave, a page at a time, in the order asked for. */
export const notePagesQuery = (query: Omit<NoteListQuery, 'cursor' | 'limit' | 'anchor'>) =>
  listPages([...noteKeys.pages, query], (page, signal) =>
    call(api.notes.list, { query: { ...query, ...page } }, { signal }),
  )

export function createNote(body: CreateNoteBody, options?: CallOptions): Promise<NoteResponse> {
  return call(api.notes.create, { body }, options)
}

/** One with a title and nothing written yet. */
export async function quickNote(name: string, make: MakeOnce) {
  const made = await make(
    'note',
    (id) => createNote({ id: idFrom(noteId, id), title: name, body: '' }),
    (there) => patchNote(there.id, { title: name }),
  )
  return { id: made.id, title: made.title ?? name }
}

export function patchNote(id: NoteId, body: UpdateNoteBody): Promise<NoteResponse> {
  return call(api.notes.update, { params: { id }, body })
}

export function deleteNote(id: NoteId): Promise<void> {
  return call(api.notes.remove, { params: { id } })
}

/** Every folder, by name. */
export const foldersQuery = () =>
  queryOptions({
    queryKey: noteKeys.folders,
    queryFn: async ({ signal }) => (await call(api.noteFolders.list, {}, { signal })).folders,
  })

export function createFolder(
  name: string,
  parentId: NoteFolderId | null = null,
): Promise<NoteFolderResponse> {
  return call(api.noteFolders.create, { body: { name, parentId } })
}

export function patchFolder(id: NoteFolderId, body: NoteFolderPatch): Promise<NoteFolderResponse> {
  return call(api.noteFolders.update, { params: { id }, body })
}

export function deleteFolder(id: NoteFolderId): Promise<void> {
  return call(api.noteFolders.remove, { params: { id } })
}
