import {
  idFrom,
  type NoteFolderId,
  type NoteId,
  noteId,
  type NoteResponse,
  type ObjectType,
} from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { pathNow, space } from '../../../platform/http/space'
import { keptDraft } from '../../../platform/ui/drafts'
import { BlockFailed } from '../../../platform/ui/Block'
import { NEW_NOTE, type NoteText } from '../../../platform/notes/noteDrafts'
import { shortDay, ymd } from '../../../platform/time/dates'
import { UNDERLINE } from '../../../platform/ui/buttonStyles'
import { KIND_ICON } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { usePhone } from '../../../platform/ui/phone'
import { Waiting } from '../../../platform/ui/Waiting'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useUnsavedNote } from '../../../shell/notes'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { SavedIn, useGoesTo } from '../../../shell/teams'
import { useRegistry } from '../../../shell/registry'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { notesQuery } from '../api'
import { NoteConnections } from '../components/NoteConnections'
import { NoteEditor } from '../components/NoteEditor'
import { hungIn } from '../logic/hung'
import { NOTES_ID } from '../logic/id'
import { useAnchorTo } from '../hooks/useAnchorTo'
import { HANDED, useNoteToTeam } from '../hooks/useNoteToTeam'
import { useNoteTitle } from '../hooks/useNoteTitle'

/**
 * `/notes/:id`: one note, written in place, or what happened to it; `/notes/new`
 * (N N): one on its own, made by its first words, in `?folder=` when a folder made it, or
 * in the folder of the note `?from=` when N N was pressed on one. One route for both, so the
 * editor the first words were typed in stays as the address turns into the note's own.
 */
export function Note() {
  const titleOf = useNoteTitle()
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const notes = useQuery(notesQuery())
  const registry = useRegistry()
  const { wrapUp } = registry
  const fresh = id === 'new'
  // The editor of a new note, and the note it made: the same editor stays as the address turns
  // into the note's own. Coming to `new` again is another editor, even from `new`, while the
  // first is still being made; only this page's own turns of the address keep it.
  const location = useLocation()
  const [seat, setSeat] = useState<{ n: number; made: NoteId | null }>({ n: 0, made: null })
  const [at, setAt] = useState({ id, key: location.key })
  if (at.id !== id || at.key !== location.key) {
    setAt({ id, key: location.key })
    if (fresh && (at.id !== id || !isOwnTurn(location.state)))
      setSeat({ n: seat.n + 1, made: null })
  }
  const seatNow = useRef(seat.n)
  seatNow.current = seat.n
  const found = fresh ? undefined : notes.data?.find((n) => n.id === idFrom(noteId, id))
  // Deleted elsewhere with words written here not yet saved: it stays as it was, and they with it.
  const lastFound = useRef(found)
  if (found) lastFound.current = found
  const unsaved = useUnsavedNote(fresh ? null : idFrom(noteId, id), NEW_NOTE)
  const note = found ?? (unsaved && lastFound.current?.id === id ? lastFound.current : undefined)
  const [search] = useSearchParams()
  const from = fresh ? notes.data?.find((n) => n.id === search.get('from')) : undefined
  const on = useMemo(() => (fresh ? hungIn(search.get('on')) : null), [fresh, search])
  const folderId = (search.get('folder') ?? from?.folderId ?? null) as NoteFolderId | null
  // Said as the folder it is made in, so the sidebar can show it there.
  useEffect(() => {
    if (from?.folderId && !search.get('folder'))
      navigate(`/${NOTES_ID}/new?folder=${from.folderId}`, { replace: true, state: OWN_TURN })
  }, [from, search, navigate])
  // The name typed for it in search, and that of the thing it is on, carried in the history entry.
  const carried = fresh ? (location.state as { name?: unknown; on?: unknown } | null) : null
  const named = carried?.name
  const toTeam = useNoteToTeam()
  const [handed] = useState(() => (fresh ? keptDraft<NoteText>(HANDED) : undefined))
  const { hasTeams } = useGoesTo(null)
  const gone = !fresh && notes.isSuccess && !note
  useForgetWhenGone('note', fresh ? null : id, gone)
  useSubjectOf(note ? { type: 'note', id: note.id, title: titleOf(note) } : null)
  useRecordRecent(
    note
      ? {
          type: 'note',
          id: note.id,
          title: titleOf(note),
          to: `/${NOTES_ID}/${note.id}`,
          kind: 'Note',
        }
      : null,
  )
  // A day's is written where the day is wrapped up.
  if (note?.day && wrapUp) return <Navigate to={wrapUp.to(note.day)} replace />
  if (gone) return <DeletedNotice type="note" id={id} />
  if (!fresh && !note)
    return isUnread(notes) ? (
      <BlockFailed what="note" onRetry={() => void notes.refetch()} />
    ) : (
      <Waiting />
    )
  return (
    // On a phone the note is written on the panel's white (the page under it takes
    // it, `data-paper`), and its foot leaves room for the row over the keyboard, which sits on the
    // tab bar when there is no keyboard.
    <div data-paper className="flex min-h-full shrink-0 flex-col max-lg:pb-14">
      <h1 tabIndex={-1} className="sr-only">
        {note ? titleOf(note) : 'New note'}
      </h1>
      {/* The one editor, on a phone too. */}
      <NoteEditor
        key={note && note.id !== seat.made ? note.id : `new:${seat.n}`}
        note={note ?? null}
        folderId={folderId}
        on={on}
        name={typeof named === 'string' ? named : null}
        onMade={(made) => {
          // Made after the address went elsewhere, or after another New note: it is not called
          // back.
          if (seatNow.current !== seat.n || pathNow() !== `/${NOTES_ID}/new`) return
          setSeat({ n: seat.n, made })
          navigate(`/${NOTES_ID}/${made}`, { replace: true, state: OWN_TURN })
        }}
        where={
          note ? (
            <>
              <HungOn note={note} />
              <NoteConnections id={note.id} />
            </>
          ) : on ? (
            <OnThing to={registry.relationFor(on.type).to(on.id)} type={on.type} id={on.id}>
              {typeof carried?.on === 'string'
                ? carried.on
                : `the ${registry.relationFor(on.type).kind.toLocaleLowerCase()}`}
            </OnThing>
          ) : (
            <p className="text-meta text-muted max-lg:hidden">Not connected</p>
          )
        }
        begins={seat.n === 0 ? handed : undefined}
        goesTo={
          // One on a thing stays where that is.
          on === null && (space.team || hasTeams)
            ? (words) => (
                <SavedIn
                  value={null}
                  onChange={(team) => {
                    if (team) void toTeam(team, words)
                  }}
                />
              )
            : undefined
        }
        onDeleted={found && (() => navigate(`/${NOTES_ID}`))}
      />
    </div>
  )
}

/** The state of an address this page turned itself, so the editor on it stays. */
const OWN_TURN = { note: 'same' } as const
const isOwnTurn = (state: unknown) =>
  typeof state === 'object' && state !== null && (state as { note?: unknown }).note === 'same'

/** What the note hangs on, and its day when that is a meeting's. */
function HungOn({ note }: { note: Pick<NoteResponse, 'anchor' | 'heldAt'> }) {
  const anchorTo = useAnchorTo()
  const today = useAccountToday()
  const zone = useTimeZone()
  const a = note.anchor
  if (!a) return <p className="text-meta text-muted max-lg:hidden">Not connected</p>
  return (
    <OnThing
      to={anchorTo(a)}
      type={a.type}
      id={a.id}
      after={note.heldAt && `, ${shortDay(ymd(new Date(note.heldAt), zone), today)}`}
    >
      {a.title ?? 'something gone'}
    </OnThing>
  )
}

function OnThing({
  to,
  type,
  id,
  after,
  children,
}: {
  to: string
  type: ObjectType
  id: string
  after?: ReactNode
  children: ReactNode
}) {
  const Icon = KIND_ICON[type]
  const phone = usePhone()
  const projects = useEveryProject().data
  const project = phone && type === 'project' ? projects?.find((p) => p.id === id) : undefined
  return (
    // Running text, so what follows sits against the name.
    <p className="min-w-0 text-meta text-muted">
      On{' '}
      <Link
        to={to}
        className="inline-flex max-w-full items-center gap-1 align-bottom text-ink max-lg:tap"
      >
        {project ? (
          <ProjectSquare project={project} />
        ) : (
          <Icon size={12} aria-hidden="true" className={`shrink-0 ${KIND_TEXT[type]}`} />
        )}
        <span className={`truncate ${UNDERLINE}`}>{children}</span>
      </Link>
      {after}
    </p>
  )
}
