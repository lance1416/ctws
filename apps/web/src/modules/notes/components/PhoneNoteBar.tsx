import type { NoteResponse } from '@ctws/contracts'
import { type RefObject, useState } from 'react'
import type { EditorHandle } from '../../../platform/editor/MarkdownEditor'
import type { Heading } from '../../../platform/editor/outline'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  type IconComponent,
  CopyLinkIcon,
  DeleteIcon,
  FileCodeIcon,
  FileIcon,
  MoreIcon,
  MoveToIcon,
  PinIcon,
  RemindIcon,
  TreeIcon,
} from '../../../platform/ui/icons'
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
            {own && (
              <Action
                icon={PinIcon}
                words={note.pinnedAt === null ? 'Pin' : 'Unpin'}
                run={() => {
                  shelve.mutate({ id: note.id, pinned: note.pinnedAt === null })
                  setSheet(null)
                }}
              />
            )}
            {note && (
              <Action
                icon={RemindIcon}
                words="Remind me…"
                run={() => {
                  setSheet(null)
                  remind({ type: 'note', id: note.id, title: title || titleOf(note) })
                }}
              />
            )}
            {own && <Action icon={MoveToIcon} words="Move to…" run={() => setSheet('folders')} />}
            {note && (
              <Action
                icon={CopyLinkIcon}
                words="Copy link"
                run={() => {
                  setSheet(null)
                  void copyLink({ type: 'note', id: note.id })
                }}
              />
            )}
            <Action
              icon={FileCodeIcon}
              words={sourceWords(source)}
              run={() => {
                onSource()
                setSheet(null)
              }}
            />
            <Action
              icon={FileIcon}
              words="Download .md"
              run={() => {
                downloadNote(title, body)
                setSheet(null)
              }}
            />
            {onDelete && (
              <Action
                icon={DeleteIcon}
                words={`Delete ${title}…`}
                stop
                run={() => {
                  setSheet(null)
                  onDelete()
                }}
              />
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

function Action({
  icon: Icon,
  words,
  stop = false,
  run,
}: {
  icon: IconComponent
  words: string
  /** Red, under a line. */
  stop?: boolean
  run: () => void
}) {
  return (
    <li className={stop ? 'mt-1 border-t border-line pt-1' : ''}>
      <button type="button" onClick={run} className={`${ROW} ${stop ? 'text-stop-t' : ''}`}>
        <Icon size={18} aria-hidden="true" className={`shrink-0 ${stop ? '' : 'text-muted'}`} />
        <span className="truncate">{words}</span>
      </button>
    </li>
  )
}
