import type { NoteResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type DragEvent } from 'react'
import { Link } from 'react-router-dom'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { KIND_ICON, NewIcon } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { PageHead } from '../../../platform/ui/PageHead'
import { dayColumn } from '../../../platform/ui/columns'
import { useDayOf } from '../../../shell/auth'
import { ModuleEmpty } from '../../../shell/layout'
import { usePhone } from '../../../platform/ui/phone'
import { notesQuery } from '../api'
import { carriesFiles, MARKDOWN_ACCEPT, useImportNotes } from '../hooks/useImportNotes'
import { PhoneNotes } from '../components/PhoneNotes'
import { NOTES_ID } from '../logic/id'
import { useNoteTitle } from '../hooks/useNoteTitle'

/** Recent shows this many before "All N". */
const SHOWN = 5

/**
 * The notes overview: the latest notes; the sidebar beside it has the pinned and the folders. A
 * phone has no sidebar: its list is the places themselves.
 */
export function NotesOverview() {
  const titleOf = useNoteTitle()
  const notes = useQuery(notesQuery())
  const dayOf = useDayOf()
  const phone = usePhone()
  const [all, setAll] = useState(false)
  const [filesOver, setFilesOver] = useState(false)
  const imports = useImportNotes()
  const picker = useRef<HTMLInputElement>(null)
  const rows = notes.data ?? []
  if (phone)
    return notes.isSuccess && rows.length === 0 ? <ModuleEmpty kind="note" /> : <PhoneNotes />
  // Picked here or dropped on the page, .md files come in on their own, in no folder.
  const importButton = (
    <>
      <button type="button" onClick={() => picker.current?.click()} className={BUTTON.secondary}>
        Import
      </button>
      <input
        ref={picker}
        type="file"
        accept={MARKDOWN_ACCEPT}
        multiple
        hidden
        aria-label="Import .md files"
        onChange={(e) => {
          void imports.importFiles([...(e.target.files ?? [])], null)
          e.target.value = ''
        }}
      />
    </>
  )
  const dropHere = {
    onDragOver: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      setFilesOver(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFilesOver(false)
    },
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e)) return
      e.preventDefault()
      setFilesOver(false)
      void imports.importFiles([...e.dataTransfer.files], null)
    },
  }
  const lit = filesOver ? 'rounded-container outline-1 outline-offset-4 outline-task' : ''
  if (notes.isSuccess && rows.length === 0)
    return (
      <div {...dropHere} className={lit}>
        <ModuleEmpty kind="note" also={importButton} />
        {imports.said}
      </div>
    )
  const shown = all ? rows : rows.slice(0, SHOWN)
  const dayWidth = dayColumn(
    shown.map((n) => dayOf(n.updatedAt)),
    3.5,
  )
  return (
    <div {...dropHere} className={`flex flex-col gap-3.5 ${lit}`}>
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <PageHead>Notes</PageHead>
        </div>
        {importButton}
        <Link to={`/${NOTES_ID}/new`} className={BUTTON.secondary}>
          <NewIcon size={16} aria-hidden="true" />
          New note
        </Link>
      </div>
      <Block kind="note" title="Recent" count={rows.length}>
        {notes.isError ? (
          <BlockFailed what="notes" onRetry={() => void notes.refetch()} />
        ) : (
          <ul className="flex flex-col py-1.5">
            {shown.map((n) => (
              <li key={n.id}>
                <Link
                  to={`/${NOTES_ID}/${n.id}`}
                  data-note-row={n.id}
                  // On a phone two lines: the note, then what it hangs on and when.
                  className="grid min-h-9 grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-center gap-x-3 px-3 text-ui hover:bg-hover max-lg:min-h-14 max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:gap-y-0.5 max-lg:py-2"
                >
                  <span className="truncate text-ink max-lg:col-span-2">{titleOf(n)}</span>
                  <Anchor note={n} />
                  <span
                    style={dayWidth}
                    className="text-right font-mono text-meta whitespace-nowrap text-muted tabular-nums"
                  >
                    {dayOf(n.updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {rows.length > shown.length && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="flex h-9 max-lg:h-11 w-full items-center border-t border-line px-3 text-ui text-muted hover:bg-hover hover:text-ink"
          >
            All {rows.length}
          </button>
        )}
      </Block>
      {imports.said}
    </div>
  )
}

/** What a note hangs on, by its kind's icon and name; nothing for one on its own. */
function Anchor({ note }: { note: NoteResponse }) {
  const a = note.anchor
  if (!a) return <span />
  const Icon = KIND_ICON[a.type]
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
      <Icon size={12} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[a.type]}`} />
      <span className="truncate">{a.title ?? 'Something gone'}</span>
    </span>
  )
}
