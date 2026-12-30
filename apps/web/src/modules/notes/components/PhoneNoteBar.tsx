import type { NoteResponse } from '@ctws/contracts'
import { type RefObject, useState } from 'react'
import type { EditorHandle } from '../../../platform/editor/MarkdownEditor'
import type { Heading } from '../../../platform/editor/outline'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { MoreIcon, TreeIcon } from '../../../platform/ui/icons'
import { useShelveNote } from '../hooks/useShelveNote'
import { FolderSheet } from './FolderSheet'
import { downloadNote } from './NoteMenu'
import { sourceWords } from '../../../platform/editor/SourceButton'
import { BarBack } from '../../../shell/layout'
import { useRemind } from '../../../shell/reminders'
import { useCopyLink } from '../../../shell/thing'
import { useNoteTitle } from '../hooks/useNoteTitle'

const ROW =
  'flex min-h-12 w-full items-center gap-3 px-4 text-left text-prose text-ink active:bg-hover'

/** Sixteen pixels further in for each step below the note's highest heading. */
const INDENT = { 1: '', 2: 'pl-8', 3: 'pl-12', 4: 'pl-16' } as const

/**
 * A note's bar on a phone: "‹ Notes", then the outline and "…", which open one sheet: the outline,
 * a heading a tap away, then the note's own actions.
 */
export function PhoneNoteBar({
  note,
  headings,
  editor,
  title,
  body,
  source,
  onSource,
  onDelete,
}: {
  note: NoteResponse | null
  headings: readonly Heading[]
  editor: RefObject<EditorHandle | null>
  title: string
  body: string
  /** The note shown as its source, and the switch, here only in the sheet. */
  source: boolean
  onSource: () => void
  /** Asks first; none for a note not yet made. */
  onDelete: (() => void) | undefined
}) {
  const copyLink = useCopyLink()
  const titleOf = useNoteTitle()
  const [sheet, setSheet] = useState<'actions' | 'folders' | null>(null)
  const shelve = useShelveNote()
  const remind = useRemind()
  const own = note !== null && note.anchor === null
  return (
    // Over the square round the link above it: "On Job hunt".
    <div className="relative -mt-1 flex min-h-11 items-center gap-1 lg:hidden">
      <BarBack />
      {headings.length > 0 && (
        <button
          type="button"
          aria-label="Outline"
          onClick={() => setSheet('actions')}
          className={ICON_BUTTON}
        >
          <TreeIcon size={20} aria-hidden="true" />
        </button>
      )}
      {note && (
        <button
          type="button"
          aria-label="More"
          onClick={() => setSheet('actions')}
          className={ICON_BUTTON}
        >
          <MoreIcon size={20} aria-hidden="true" />
        </button>
      )}
      {sheet === 'actions' && (
        <BottomSheet
          title={headings.length > 0 ? 'Outline' : 'Note'}
          onClose={() => setSheet(null)}
        >
          {headings.length > 0 && (
            <ul aria-label="Outline" className="border-b border-line py-1">
              {headings.map((h) => (
                <li key={h.offset}>
                  <button
                    type="button"
                    onClick={() => {
                      setSheet(null)
                      editor.current?.goTo(h.offset)
                    }}
                    className={`${ROW} ${INDENT[h.depth]}`}
                  >
                    {h.words}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ul className="py-1 pb-2">
            <li>
              <button
                type="button"
                onClick={() => {
                  onSource()
                  setSheet(null)
                }}
                className={ROW}
              >
                {sourceWords(source)}
              </button>
            </li>
            {own && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    shelve.mutate({ id: note.id, pinned: note.pinnedAt === null })
                    setSheet(null)
                  }}
                  className={ROW}
                >
                  {note.pinnedAt === null ? 'Pin' : 'Unpin'}
                </button>
              </li>
            )}
            {own && (
              <li>
                <button type="button" onClick={() => setSheet('folders')} className={ROW}>
                  Move to a folder…
                </button>
              </li>
            )}
            {note && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setSheet(null)
                    remind({ type: 'note', id: note.id, title: title || titleOf(note) })
                  }}
                  className={ROW}
                >
                  Remind me…
                </button>
              </li>
            )}
            {note && (
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setSheet(null)
                    void copyLink({ type: 'note', id: note.id })
                  }}
                  className={ROW}
                >
                  Copy link
                </button>
              </li>
            )}
            <li>
              <button
                type="button"
                onClick={() => {
                  downloadNote(title, body)
                  setSheet(null)
                }}
                className={ROW}
              >
                Download as .md
              </button>
            </li>
            {onDelete && (
              <li className="mt-1 border-t border-line pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSheet(null)
                    onDelete()
                  }}
                  className={`${ROW} text-stop-t`}
                >
                  <span className="truncate">Delete {title}…</span>
                </button>
              </li>
            )}
          </ul>
        </BottomSheet>
      )}
      {sheet === 'folders' && own && (
        <FolderSheet
          at={note.folderId}
          onPick={(folderId) => shelve.mutate({ id: note.id, folderId })}
          forNote={note.id}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  )
}
