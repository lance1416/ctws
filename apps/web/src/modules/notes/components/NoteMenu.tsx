import type { NoteFolderId, NoteId, NoteResponse } from '@ctws/contracts'
import { sourceWords } from '../../../platform/editor/SourceButton'
import { SOURCE_KEYS } from '../../../platform/editor/noteKeys'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  CollapseIcon,
  CopyLinkIcon,
  DeleteIcon,
  FileCodeIcon,
  FileIcon,
  MoreIcon,
  MoveToIcon,
  PinIcon,
} from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE, MENU_SURFACE_HELD } from '../../../platform/ui/menuSurface'
import { foldersQuery } from '../api'
import { fileNameOf } from '../logic/download'
import { foldersInTree } from '../logic/shelves'
import { askNewFolder, askReveal } from '../hooks/sidebarAsk'
import { useShelveNote } from '../hooks/useShelveNote'
import { RemindItem } from '../../../shell/reminders'
import { useCopyLink } from '../../../shell/thing'
import { useNoteTitle } from '../hooks/useNoteTitle'

/** Hands the browser the note's text as a `.md` file named for it. */
export function downloadNote(title: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileNameOf(title)
  a.click()
  URL.revokeObjectURL(url)
}

/** What "No folder" stands for in the radio group, which takes strings only. */
const NONE = ''

/** A note's "…": what every thing's has, and its folder, its source and its file. */
export function NoteMenu({
  note,
  title,
  body,
  source,
  onSource,
  onDelete,
  moving,
  onClosed,
}: {
  note: NoteResponse | null
  title: string
  body: string
  /** The note shown as its source, and the switch. */
  source: boolean
  onSource: () => void
  /** Asks first; none for a note not yet made. */
  onDelete: (() => void) | undefined
  /** Asked for by search's Move to…: it opens as the folders alone. */
  moving: boolean
  onClosed: () => void
}) {
  const titleOf = useNoteTitle()
  const copyLink = useCopyLink()
  const [open, setOpen] = useState(false)
  const filing = note !== null && note.anchor === null
  return (
    <DropdownMenu.Root
      modal={false}
      open={open || moving}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) onClosed()
      }}
    >
      <DropdownMenu.Trigger aria-label="More" title="More" className={`${ICON_BUTTON} shrink-0`}>
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {moving && filing ? (
          <MenuContent align="end" sideOffset={4} className={`${MENU_SURFACE} flex flex-col`}>
            <MoveToFolder note={note} />
          </MenuContent>
        ) : (
          <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
            {note && (
              <RemindItem thing={{ type: 'note', id: note.id, title: title || titleOf(note) }} />
            )}
            {filing && <MoveToItem note={note} />}
            {note && (
              <DropdownMenu.Item
                onSelect={() => void copyLink({ type: 'note', id: note.id })}
                className={MENU_ITEM}
              >
                <CopyLinkIcon size={14} aria-hidden="true" className="text-muted" />
                Copy link
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item onSelect={onSource} className={MENU_ITEM}>
              <FileCodeIcon size={14} aria-hidden="true" className="text-muted" />
              {sourceWords(source)}
              <span className="ml-auto pl-4 text-meta text-muted">{SOURCE_KEYS}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => downloadNote(title, body)} className={MENU_ITEM}>
              <FileIcon size={14} aria-hidden="true" className="text-muted" />
              Download .md
            </DropdownMenu.Item>
            {onDelete && (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-line" />
                <DropdownMenu.Item onSelect={onDelete} className={`${MENU_ITEM} text-stop-t`}>
                  <DeleteIcon size={14} aria-hidden="true" className="shrink-0" />
                  <span className="truncate">Delete {title}…</span>
                </DropdownMenu.Item>
              </>
            )}
          </MenuContent>
        )}
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** "Move to…" in a note's menu, the folders behind it. */
export function MoveToItem({ note }: { note: NoteResponse }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={`${MENU_ITEM} data-[state=open]:bg-hover`}>
        <MoveToIcon size={14} aria-hidden="true" className="text-muted" />
        Move to…
        <CollapseIcon size={12} aria-hidden="true" className="ml-auto text-muted" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={4} className={MENU_SURFACE_HELD}>
          <MoveToFolder note={note} />
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

/**
 * The folders a note on its own can go in, then a new one made in the sidebar's own row with this
 * note put in it.
 */
function MoveToFolder({ note }: { note: NoteResponse }) {
  const shelve = useShelveNote()
  return (
    <>
      <FolderChoices
        at={note.folderId}
        onPick={(folderId) => shelve.mutate({ id: note.id, folderId })}
      />
      <DropdownMenu.Separator className="my-1 h-px bg-line" />
      {/* Made in the sidebar's own row, and this note put in it. */}
      <DropdownMenu.Item onSelect={() => askNewFolder(note.id)} className={MENU_ITEM}>
        New folder…
      </DropdownMenu.Item>
    </>
  )
}

/** A menu's list of the folders a note or a folder can go in, the one it is in ticked, or none. */
export function FolderChoices({
  at,
  refuses = () => false,
  onPick,
}: {
  at: NoteFolderId | null
  /** Greyed: a folder does not go into itself, or below the third level. */
  refuses?: (into: NoteFolderId) => boolean
  onPick: (into: NoteFolderId | null) => void
}) {
  const folders = useQuery(foldersQuery()).data ?? []
  return (
    <DropdownMenu.RadioGroup
      className="flex min-h-0 flex-col"
      value={at ?? NONE}
      onValueChange={(v) => onPick(v === NONE ? null : (v as NoteFolderId))}
    >
      <DropdownMenu.RadioItem value={NONE} className={MENU_ITEM}>
        <span className="flex-1">No folder</span>
        <DropdownMenu.ItemIndicator className="text-meta text-muted">✓</DropdownMenu.ItemIndicator>
      </DropdownMenu.RadioItem>
      <DropdownMenu.Separator className="my-1 h-px bg-line" />
      {/* Only the folders scroll: none and a new one stay in sight however many there are. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {foldersInTree(folders).map(({ folder: f, depth }) => (
          <DropdownMenu.RadioItem
            key={f.id}
            value={f.id}
            disabled={refuses(f.id)}
            // Each level 16 further in; the one it is in already muted.
            style={{ paddingLeft: `${0.5 + (depth - 1)}rem` }}
            className={`${MENU_ITEM} data-[disabled]:opacity-50 ${f.id === at ? 'text-muted' : ''}`}
          >
            <span className="flex-1 truncate">{f.name}</span>
            <DropdownMenu.ItemIndicator className="text-meta text-muted">
              ✓
            </DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>
        ))}
      </div>
    </DropdownMenu.RadioGroup>
  )
}

/**
 * The pin beside a note on its own's title, one switch: ink while the note is
 * pinned, muted while it is not; its hover says what a press does.
 */
export function PinButton({ note }: { note: NoteResponse }) {
  const shelve = useShelveNote()
  const pinned = note.pinnedAt !== null
  return (
    <button
      type="button"
      aria-pressed={pinned}
      aria-label="Pin"
      title={pinned ? 'Unpin' : 'Pin'}
      onClick={() => shelve.mutate({ id: note.id, pinned: !pinned })}
      // The variant, not a plain `text-ink`: the button's own `text-muted` would win over that.
      className={`${ICON_BUTTON} aria-pressed:text-ink`}
    >
      <PinIcon size={16} aria-hidden="true" />
    </button>
  )
}

/**
 * The head's tag for the folder a note is in, its name alone: a folder is no kind, and the folder
 * glyph is a project's. A press shows the note in the sidebar.
 */
export function FolderTag({
  folderId,
  noteId,
}: {
  folderId: NoteFolderId | null
  /** The note it is on; none for one not yet made, in a folder from the start. */
  noteId: NoteId | null
}) {
  const folder = useQuery(foldersQuery()).data?.find((f) => f.id === folderId)
  if (!folder) return null
  return (
    <button
      type="button"
      onClick={() => noteId && askReveal(noteId)}
      // Its ground always the hover grey, as a tag's; not only under the pointer.
      className="inline-flex h-5.5 items-center rounded-control bg-hover px-1.5 text-meta text-muted hover:text-ink"
    >
      {folder.name}
    </button>
  )
}
