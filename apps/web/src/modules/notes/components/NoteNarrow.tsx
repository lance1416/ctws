import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { shortDay, ymd } from '../../../platform/time/dates'
import { KIND_ICON, type Kind } from '../../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TEXT, KIND_TINT } from '../../../platform/ui/kinds'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { InspectLink, NarrowHead } from '../../../shell/inspector'
import { useRegistry } from '../../../shell/registry'
import { notesQuery } from '../api'
import { useNoteTitle } from '../hooks/useNoteTitle'
import { ReminderChip } from '../../../shell/reminders'

/** A note in the inspector, read only; Edit opens its page to write. */
export function NoteNarrow({ id }: { id: string }) {
  const titleOf = useNoteTitle()
  const notes = useQuery(notesQuery())
  const zone = useTimeZone()
  const today = useAccountToday()
  const relationFor = useRegistry().relationFor
  const note = notes.data?.find((n) => n.id === id)
  if (notes.isSuccess && !note)
    return <p className="p-4 text-ui text-muted">This note is not here any more.</p>
  if (!note)
    return isUnread(notes) ? <BlockFailed what="note" onRetry={() => void notes.refetch()} /> : null
  const on = note.anchor
  const OnIcon = on ? KIND_ICON[on.type as Kind] : null
  const day = note.heldAt ?? note.updatedAt
  return (
    <>
      <NarrowHead
        mark={<KIND_ICON.note size={20} aria-hidden="true" className={KIND_TEXT.note} />}
        title={titleOf(note)}
        tags={
          <>
            {on && on.title && (
              <span className="inline-flex items-center gap-1.5 text-muted">
                On
                <InspectLink
                  thing={{ type: on.type, id: on.id }}
                  to={relationFor(on.type).to(on.id)}
                  className={`inline-flex h-5.5 items-center gap-1 rounded-small px-2 font-medium hover:underline ${KIND_TINT[on.type as Kind]} ${KIND_ON_TINT[on.type as Kind]}`}
                >
                  {OnIcon && <OnIcon size={12} aria-hidden="true" />}
                  {on.title}
                </InspectLink>
              </span>
            )}
            <span className="font-mono text-muted tabular-nums">
              {shortDay(ymd(new Date(day), zone), today)}
            </span>
            <ReminderChip thing={{ type: 'note', id, title: titleOf(note) }} />
          </>
        }
      />
      <div className="border-t border-line px-4 py-3 text-ui">
        <NoteBody source={note.body} />
      </div>
    </>
  )
}
