import type { NoteResponse } from '@ctws/contracts'
import { dayNoteShortTitle } from '@ctws/core'
import { useDraggable } from '@dnd-kit/core'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { inTurn } from '../../../platform/http/inTurn'
import { problemText } from '../../../platform/http/api'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import { KIND_ICON, MoreIcon, WrapUpIcon } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE, MENU_SURFACE_HELD } from '../../../platform/ui/menuSurface'
import { isOwnPress } from '../../../platform/ui/ownPress'
import { useAccountToday } from '../../../shell/auth'
import { useDestroy } from '../../../shell/detail'
import { useLinksLost } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { deleteNote, noteKeys, notesQuery, patchNote } from '../api'
import { useShelveNote } from '../hooks/useShelveNote'
import { NOTES_ID } from '../logic/id'
import type { DayNote } from '../logic/shelves'
import { useNoteTitle } from '../hooks/useNoteTitle'
import { downloadNote, MoveToFolder } from './NoteMenu'
import { RowNameField } from './RowNameField'

export const NOTE_ROW = ({ isActive }: { isActive: boolean }) =>
  `mx-1.5 flex h-7.5 items-center gap-2 rounded-control px-2 text-ui hover:bg-hover ${
    isActive ? 'bg-select font-medium text-ink' : 'text-ink'
  }`

/**
 * A note in the sidebar. On hover its "…", the same menu as a right press; once deleted, the next
 * in the list is shown. One on its own is dragged to a folder; one on a thing goes where the thing
 * is, so it has no pin and no folder.
 */
export function NoteRow({
  note,
  place,
  onDeleted,
}: {
  note: NoteResponse
  /** Where in the list this row is: a pinned note in a folder is listed twice, each a drag. */
  place: string
  /** Where to go once it is gone: the next note in the list. */
  onDeleted: () => void
}) {
  const titleOf = useNoteTitle()
  const type = note.anchor?.type ?? 'note'
  const Icon = KIND_ICON[type]
  const own = note.anchor === null
  const drag = useDraggable({ id: `${place}:${note.id}`, data: { note: note.id }, disabled: !own })
  const shelve = useShelveNote()
  const drafts = useNoteDrafts()
  const rename = useRenameNote()
  const drop = useDestroy({
    type: 'note',
    id: note.id,
    remove: () => deleteNote(note.id).then(() => drafts.deleted(note.id)),
    awaits: [noteKeys.all],
    onDone: onDeleted,
  })
  const links = useLinksLost('note')
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [asking, setAsking] = useState(false)
  const title = titleOf(note)

  if (renaming)
    return (
      <li data-note-row={note.id}>
        <RowNameField
          initial={note.title ?? ''}
          label={`Rename ${title}`}
          lead={<Icon size={14} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[type]}`} />}
          error={rename.isError ? problemText(rename.error) : null}
          onCommit={(name) =>
            rename.mutate({ note, title: name }, { onSuccess: () => setRenaming(false) })
          }
          onCancel={() => {
            rename.reset()
            setRenaming(false)
          }}
        />
      </li>
    )
  return (
    <li
      data-note-row={note.id}
      ref={drag.setNodeRef}
      // Not a press in its menu, or in the question before it is deleted.
      onPointerDown={(e) => isOwnPress(e) && drag.listeners?.onPointerDown?.(e)}
      className={drag.isDragging ? 'opacity-40' : ''}
    >
      <div
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu(true)
        }}
        className="group relative"
      >
        <NavLink to={`/${NOTES_ID}/${note.id}`} className={NOTE_ROW}>
          <Icon size={14} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[type]}`} />
          <span className="truncate pr-6">{title}</span>
        </NavLink>
        <DropdownMenu.Root open={menu} onOpenChange={setMenu} modal={false}>
          <DropdownMenu.Trigger
            aria-label={`More for ${title}`}
            // Shown on hover, and while the row has the keyboard, so Tab reaches it.
            className={`absolute top-0.75 right-2.5 size-6 place-items-center rounded-control text-muted group-focus-within:grid group-hover:grid hover:bg-hover hover:text-ink ${
              menu ? 'grid' : 'hidden'
            }`}
          >
            <MoreIcon size={14} aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
              <DropdownMenu.Item onSelect={() => setRenaming(true)} className={MENU_ITEM}>
                Rename
              </DropdownMenu.Item>
              {own && (
                <DropdownMenu.Item
                  onSelect={() => shelve.mutate({ id: note.id, pinned: note.pinnedAt === null })}
                  className={MENU_ITEM}
                >
                  {note.pinnedAt === null ? 'Pin' : 'Unpin'}
                </DropdownMenu.Item>
              )}
              {own && (
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger className={`${MENU_ITEM} data-[state=open]:bg-hover`}>
                    Move to a folder…
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.SubContent sideOffset={4} className={MENU_SURFACE_HELD}>
                      <MoveToFolder note={note} />
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
              )}
              <DropdownMenu.Item
                onSelect={() => downloadNote(title, note.body)}
                className={MENU_ITEM}
              >
                Download as .md
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              <DropdownMenu.Item
                onSelect={() => {
                  links.ask(note.id)
                  setAsking(true)
                }}
                className={`${MENU_ITEM} text-stop-t`}
              >
                Delete…
              </DropdownMenu.Item>
            </MenuContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      {asking && (
        <DeleteConfirm
          label={`Delete ${title}`}
          message={`Delete ${title}? The note goes, with everything written in it.${links.lost ?? ''} The people and things it mentions stay.`}
          confirm={`Delete ${title}`}
          busy={links.lost === null || drop.isPending}
          onConfirm={() => drop.mutate(undefined, { onSettled: () => setAsking(false) })}
          onCancel={() => setAsking(false)}
        />
      )}
    </li>
  )
}

/**
 * A day's note in the sidebar, by its short name: it opens on that day's wrap-up, and has no menu
 * and no drag.
 */
export function DayRow({ note }: { note: DayNote }) {
  const titleOf = useNoteTitle()
  const today = useAccountToday()
  return (
    <li data-note-row={note.id}>
      <NavLink to={`/${NOTES_ID}/${note.id}`} className={NOTE_ROW}>
        <WrapUpIcon size={14} aria-hidden="true" className={`shrink-0 ${KIND_TEXT.note}`} />
        <span title={titleOf(note)} className="truncate">
          {dayNoteShortTitle(note.day, today)}
        </span>
      </NavLink>
    </li>
  )
}

/** A note's title, written in its row: the list and the page take it at once. */
function useRenameNote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ note, title }: { note: NoteResponse; title: string }) =>
      inTurn(`note:${note.id}`, () => patchNote(note.id, { title })),
    meta: { changes: ['note'] },
    onSuccess: (saved) =>
      qc.setQueryData(notesQuery().queryKey, (was: NoteResponse[] = []) =>
        was.map((n) => (n.id === saved.id ? saved : n)),
      ),
  })
}
