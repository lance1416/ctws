import type { NoteFolderResponse, NoteResponse } from '@ctws/contracts'
import { mayGoInto } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import {
  CollapseIcon,
  KIND_ICON,
  MoreIcon,
  NewIcon,
  PinIcon,
  WrapUpIcon,
} from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { useAccountToday } from '../../../shell/auth'
import { FilteredEmpty, MORE_PATH, PhoneHead, SidebarFilter } from '../../../shell/layout'
import { foldersQuery, notesQuery } from '../api'
import { NOTES_ID } from '../logic/id'
import { everyShelf, shelvesOf, type Shelf } from '../logic/shelves'
import { useFolderActions } from '../hooks/useFolderActions'
import { useNoteTitle } from '../hooks/useNoteTitle'
import { FolderSheet } from './FolderSheet'

const ROW = 'flex min-h-12 items-center gap-3 px-4 text-prose text-ink active:bg-hover'
const CARD = 'overflow-hidden rounded-phone border border-line bg-panel'

/**
 * Notes on a phone, each place a card. A folder, at any of its three levels, opens on the same page
 * (`?folder=`), its "‹" back to the folder it is in, or to Notes.
 */
export function PhoneNotes() {
  const notes = useQuery(notesQuery())
  const folders = useQuery(foldersQuery())
  const [params] = useSearchParams()
  const [typed, setTyped] = useState('')
  const today = useAccountToday()
  const s = shelvesOf(notes.data ?? [], folders.data ?? [], today, typed)
  const shelves = everyShelf(s.folders)
  const open = shelves.find((f) => f.folder.id === params.get('folder'))
  const over = open && shelves.find((f) => f.folder.id === open.folder.parentId)
  const newNote = (
    <Link to={`/${NOTES_ID}/new`} aria-label="New note" className={ICON_BUTTON}>
      <NewIcon size={20} aria-hidden="true" />
    </Link>
  )

  if (open)
    return (
      <div className="flex flex-col gap-3">
        <PhoneHead
          title={open.folder.name}
          back={
            over
              ? { to: `/${NOTES_ID}?folder=${over.folder.id}`, label: over.folder.name }
              : { to: `/${NOTES_ID}`, label: 'Notes' }
          }
          actions={
            <>
              {newNote}
              <FolderMore folder={open.folder} folders={folders.data ?? []} />
            </>
          }
        />
        {/* The places of the list itself, each its own card; one with none is not drawn. */}
        {open.pinned.length > 0 && (
          <Place title="Pinned" icon={<PinIcon size={12} aria-hidden="true" />}>
            {open.pinned.map((n) => (
              <NoteRow key={n.id} note={n} />
            ))}
          </Place>
        )}
        {open.folders.length > 0 && (
          <Place title="Folders">
            {open.folders.map((f) => (
              <FolderRow key={f.folder.id} shelf={f} />
            ))}
          </Place>
        )}
        {open.notes.length > 0 && (
          <Place title="Notes">
            {open.notes.map((n) => (
              <NoteRow key={n.id} note={n} />
            ))}
          </Place>
        )}
      </div>
    )

  const nothing =
    s.pinned.length + s.loose.length + s.onThings.length + s.days.length === 0 &&
    s.folders.every((f) => f.count === 0)
  return (
    <div className="flex flex-col gap-3">
      <PhoneHead title="Notes" back={{ to: MORE_PATH, label: 'More' }} actions={newNote} />
      <SidebarFilter what="notes" value={typed} onChange={setTyped} />
      {s.pinned.length > 0 && (
        <Place title="Pinned" icon={<PinIcon size={12} aria-hidden="true" />}>
          {s.pinned.map((n) => (
            <NoteRow key={n.id} note={n} />
          ))}
        </Place>
      )}
      {s.folders.length > 0 && (
        <Place title="Folders">
          {s.folders.map((f) => (
            <FolderRow key={f.folder.id} shelf={f} />
          ))}
        </Place>
      )}
      {s.loose.length > 0 && (
        <Place title={s.folders.length > 0 ? 'Not in a folder' : 'On their own'}>
          {s.loose.map((n) => (
            <NoteRow key={n.id} note={n} />
          ))}
        </Place>
      )}
      {s.onThings.length > 0 && (
        <Place title="On other things">
          {s.onThings.map((n) => (
            <NoteRow key={n.id} note={n} />
          ))}
        </Place>
      )}
      {s.days.length > 0 && (
        <Place title="Days">
          {s.days.map((n) => (
            <NoteRow key={n.id} note={n} />
          ))}
        </Place>
      )}
      {typed.trim() !== '' && nothing && (
        <FilteredEmpty typed={typed} onClear={() => setTyped('')} />
      )}
    </div>
  )
}

/** A folder's "…": Move to a folder…. */
function FolderMore({
  folder,
  folders,
}: {
  folder: NoteFolderResponse
  folders: readonly NoteFolderResponse[]
}) {
  const [sheet, setSheet] = useState<'actions' | 'folders' | null>(null)
  const { move } = useFolderActions()
  return (
    <>
      <button
        type="button"
        aria-label={`More for ${folder.name}`}
        onClick={() => setSheet('actions')}
        className={ICON_BUTTON}
      >
        <MoreIcon size={20} aria-hidden="true" />
      </button>
      {sheet === 'actions' && (
        <BottomSheet title={folder.name} onClose={() => setSheet(null)}>
          <button
            type="button"
            onClick={() => setSheet('folders')}
            className={`${ROW} mb-2 w-full text-left`}
          >
            Move to a folder…
          </button>
        </BottomSheet>
      )}
      {sheet === 'folders' && (
        <FolderSheet
          at={folder.parentId}
          refuses={(into) => !mayGoInto(folders, folder.id, into)}
          onPick={(parentId) => {
            if (parentId !== folder.parentId) move.mutate({ id: folder.id, parentId })
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  )
}

/** One of the places: its small heading, then its rows on a card. */
function Place({
  title,
  icon,
  children,
}: {
  title: string
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h2 className="flex items-center gap-1.5 px-1 text-meta text-muted">
        {icon}
        {title}
      </h2>
      <ul className={`${CARD} divide-y divide-line`}>{children}</ul>
    </section>
  )
}

/** A folder, by name, with every note in it and in the folders under it; none, no number. */
function FolderRow({ shelf: { folder, count } }: { shelf: Shelf }) {
  return (
    <li>
      <Link to={`/${NOTES_ID}?folder=${folder.id}`} className={ROW}>
        <span className="flex-1 truncate">{folder.name}</span>
        <span data-count className="text-meta text-muted tabular-nums">
          {count || null}
        </span>
        <CollapseIcon size={16} aria-hidden="true" className="text-muted" />
      </Link>
    </li>
  )
}

/** A note, by name, with its kind's mark: a note's own, or what it hangs on. */
function NoteRow({ note }: { note: NoteResponse }) {
  const titleOf = useNoteTitle()
  const type = note.anchor?.type ?? 'note'
  const Icon = note.day ? WrapUpIcon : KIND_ICON[type]
  return (
    <li data-note-row={note.id}>
      <Link to={`/${NOTES_ID}/${note.id}`} className={ROW}>
        <Icon size={20} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[type]}`} />
        <span className="flex-1 truncate">{titleOf(note)}</span>
        <CollapseIcon size={16} aria-hidden="true" className="text-muted" />
      </Link>
    </li>
  )
}
