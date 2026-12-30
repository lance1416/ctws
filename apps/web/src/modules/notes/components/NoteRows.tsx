import type { NoteFolderResponse, NoteResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { KIND_ICON, NoteFolderIcon, PinIcon, WrapUpIcon } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { OneLine } from '../../../platform/ui/OneLine'
import { usePhone } from '../../../platform/ui/phone'
import { useDayOf } from '../../../shell/auth'
import { foldersQuery } from '../api'
import { useAnchorTo } from '../hooks/useAnchorTo'
import { useNoteTitle } from '../hooks/useNoteTitle'
import { NOTES_ID } from '../logic/id'

export const NOTE_COLS = 'grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_6rem]'
export const NOTE_HEADS = [['Note'], ['Where'], ['Edited']] as const

const DAY = 'font-mono text-meta whitespace-nowrap text-muted tabular-nums'

/** Each note a row; a card on a phone. */
export function NoteRows({ rows }: { rows: readonly NoteResponse[] }) {
  const phone = usePhone()
  const folders = useQuery(foldersQuery()).data
  const Row = phone ? NoteCard : NoteLine
  return rows.map((n) => (
    <Row key={n.id} note={n} folder={folders?.find((f) => f.id === n.folderId)} />
  ))
}

type RowProps = { note: NoteResponse; folder: NoteFolderResponse | undefined }

/** A day's note has the wrap-up's mark; any other, a note's. */
function NoteMark({ note }: { note: NoteResponse }) {
  const Icon = note.day ? WrapUpIcon : KIND_ICON.note
  return <Icon size={16} aria-hidden="true" className={`shrink-0 ${KIND_TEXT.note}`} />
}

function Pinned({ note }: { note: NoteResponse }) {
  if (note.pinnedAt === null) return null
  return (
    <span title="Pinned" className="shrink-0 text-muted">
      <PinIcon size={12} aria-hidden="true" />
      <span className="sr-only">Pinned</span>
    </span>
  )
}

function NoteLine({ note: n, folder }: RowProps) {
  const titleOf = useNoteTitle()
  const dayOf = useDayOf()
  const anchorTo = useAnchorTo()
  const a = n.anchor
  const Icon = a && KIND_ICON[a.type]
  return (
    <div
      role="row"
      data-note={n.id}
      className={`relative grid min-h-10 items-center gap-x-3 border-b border-line px-3 last:border-b-0 hover:bg-hover ${NOTE_COLS}`}
    >
      <span role="rowheader" className="flex min-w-0 items-center gap-2.5">
        <NoteMark note={n} />
        {/* The whole row opens the note; what it is on or in, above it, itself. */}
        <Link
          to={`/${NOTES_ID}/${n.id}`}
          className="min-w-0 truncate text-ui font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          {titleOf(n)}
        </Link>
        <Pinned note={n} />
      </span>
      <span role="cell" className="flex min-w-0 items-center gap-1.5 text-ui text-muted">
        {a && Icon ? (
          <>
            <Icon size={14} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[a.type]}`} />
            {a.title === null ? (
              'Something gone'
            ) : (
              <Link to={anchorTo(a)} className="relative min-w-0 truncate text-ink hover:underline">
                {a.title}
              </Link>
            )}
          </>
        ) : (
          folder && (
            <>
              <NoteFolderIcon size={14} aria-hidden="true" className="shrink-0" />
              <Link
                to={`/${NOTES_ID}?folder=${folder.id}`}
                className="relative min-w-0 truncate hover:text-ink hover:underline"
              >
                {folder.name}
              </Link>
            </>
          )
        )}
      </span>
      <span role="cell" className={DAY}>
        {dayOf(n.updatedAt)}
      </span>
    </div>
  )
}

/** A phone's card: the note, what it is on or in under it, and when it was last edited. */
function NoteCard({ note: n, folder }: RowProps) {
  const titleOf = useNoteTitle()
  const dayOf = useDayOf()
  const under = n.anchor ? (n.anchor.title ?? 'Something gone') : folder?.name
  return (
    <li data-note={n.id} className="border-b border-line last:border-b-0">
      <Link to={`/${NOTES_ID}/${n.id}`} className="flex min-h-15 items-center gap-3 px-3 py-2">
        <NoteMark note={n} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <OneLine className="text-row-head text-ink">{titleOf(n)}</OneLine>
            <Pinned note={n} />
          </span>
          {under && <OneLine className="text-meta text-muted">{under}</OneLine>}
        </span>
        <span className={DAY}>{dayOf(n.updatedAt)}</span>
      </Link>
    </li>
  )
}
