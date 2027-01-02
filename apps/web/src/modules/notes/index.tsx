import { dayNoteTitle } from '@ctws/core'
import { lazyPage } from '../../platform/ui/lazyPage'
import { thingPage, topPage } from '../../shell/layout'
import { noteConnectionsList } from './components/NoteConnections'
import { NoteNarrow } from './components/NoteNarrow'
import { KIND_ICON } from '../../platform/ui/icons'
import type { WorkspaceModule } from '../../shell/contract'
import { dayNotesQuery, noteKeys } from './api'
import { NotesCount, NotesSidebar } from './components/NotesSidebar'
import { newNoteOn } from './logic/hung'
import { NOTES_ID } from './logic/id'
import { DayNote } from './components/DayNote'
import { useDayNoteEntries } from './hooks/dayNoteEntries'
const Note = lazyPage(() => import('./pages/Note').then((m) => m.Note))
const NotesOverview = lazyPage(() => import('./pages/NotesOverview').then((m) => m.NotesOverview))

const PAGE = topPage('Notes')
/** One of them, under its kind in the breadcrumbs. */
const THING = thingPage('Notes', '/notes')

/**
 * Notes: a kind of its own, standing alone or hung on a meeting, a project, a person or an
 * organisation.
 */
export const notesModule: WorkspaceModule = {
  id: NOTES_ID,
  label: 'Notes',
  inTeams: true,
  kind: {
    label: 'Notes',
    to: `/${NOTES_ID}`,
    Count: NotesCount,
    List: NotesSidebar,
    chord: 'notes',
    order: 50,
  },
  routes: [
    { index: true, element: <NotesOverview />, handle: PAGE },
    // `new` too: the note it makes keeps the editor it was typed in (see Note).
    { path: ':id', element: <Note />, handle: THING },
  ],
  creates: [
    {
      kind: 'note',
      key: 'n',
      label: 'Note',
      // From a note, the new one goes where that one is: the page reads its folder.
      to: (about) => `/${NOTES_ID}/new${about?.type === 'note' ? `?from=${about.id}` : ''}`,
      on: newNoteOn,
    },
  ],
  chords: [{ id: 'notes', key: 'n', label: 'Notes', resolve: () => `/${NOTES_ID}`, order: 55 }],
  weekCounts: [{ key: 'meetingsWithNotes', label: 'With notes', icon: KIND_ICON.note, order: 20 }],
  DayNote,
  // Only the mark on a day that has one; the day opens its wrap-up.
  calendar: {
    label: 'Notes',
    useEntries: useDayNoteEntries,
    prefetch: (qc, range) => void qc.prefetchQuery(dayNotesQuery(range)),
    show: (e, today) => ({
      to: `/${NOTES_ID}/${e.id}`,
      label: 'note',
      title: dayNoteTitle(e.day, today),
    }),
  },
  relations: [
    {
      type: 'note',
      kind: 'Note',
      plural: 'Notes',
      to: (id) => `/${NOTES_ID}/${id}`,
      // Read only in the inspector; written on its page, which is its Edit.
      Narrow: NoteNarrow,
      edit: (id) => `/${NOTES_ID}/${id}`,
    },
  ],
  lists: [noteConnectionsList],
  // What a note hangs on is named on it.
  reads: [
    {
      queryKey: noteKeys.all,
      of: ['note', 'meeting', 'project', 'person', 'organisation'],
    },
  ],
}
