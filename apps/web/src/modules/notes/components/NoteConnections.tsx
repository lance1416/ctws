import type { NoteId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { LINK } from '../../../platform/ui/buttonStyles'
import { KIND_ICON } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { Connections, connectionsQuery } from '../../../shell/connections'
import type { InspectorList } from '../../../shell/contract'
import { ListHead, useNarrowName, useShowInInspector } from '../../../shell/inspector'
import { notesQuery } from '../api'
import { useNoteTitle } from '../hooks/useNoteTitle'

/** Its name in the inspector's address: `?inspect=list:note-connections.<id>`. */
const NOTE_CONNECTIONS = 'note-connections'

/** "3 connections", over a note's text: pressed, what they are, in the inspector. */
export function NoteConnections({ id }: { id: NoteId }) {
  const show = useShowInInspector()
  const total = useQuery(connectionsQuery({ type: 'note', id })).data?.total
  if (total === undefined) return null
  return (
    <button
      type="button"
      onClick={() => show({ type: 'list', id: `${NOTE_CONNECTIONS}.${id}` })}
      className={`${LINK} text-meta whitespace-nowrap max-lg:tap`}
    >
      {total === 0 ? 'No connections yet' : total === 1 ? '1 connection' : `${total} connections`}
    </button>
  )
}

function NoteConnectionsList({ arg }: { arg: string }) {
  const titleOf = useNoteTitle()
  const phone = usePhone()
  const notes = useQuery(notesQuery())
  const note = notes.data?.find((n) => n.id === arg)
  const title = note ? titleOf(note) : undefined
  useNarrowName(title)
  if (isUnread(notes))
    return <BlockFailed what="connections" onRetry={() => void notes.refetch()} />
  if (!note || title === undefined)
    return notes.isSuccess ? (
      <p className="p-4 text-ui text-muted">This note is not here any more.</p>
    ) : null
  return (
    <>
      {/* A phone's sheet has the name, and close, in its bar. */}
      {!phone && (
        <ListHead badge={{ icon: KIND_ICON.note, tint: 'bg-note-bg text-note' }} title={title} />
      )}
      {/* Its own line lies on the one over it. */}
      <div className="-mt-px">
        <Connections of={{ type: 'note', id: note.id, title }} />
      </div>
    </>
  )
}

export const noteConnectionsList: InspectorList = {
  name: NOTE_CONNECTIONS,
  label: 'Note',
  icon: KIND_ICON.note,
  isNamedInBar: true,
  Body: NoteConnectionsList,
}
