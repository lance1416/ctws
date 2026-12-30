import type { MeetingOccurrence, NoteResponse } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent } from 'react'
import { Link } from 'react-router-dom'
import { isFirstRead, isGone } from '../../../platform/http/gone'
import { shortDay, weekdayDay } from '../../../platform/time/dates'
import { BlockFailed } from '../../../platform/ui/Block'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { OpenPageIcon, TreeIcon } from '../../../platform/ui/icons'
import { useHoldsBelow, useIsShown } from '../../../platform/ui/InOrder'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { usePhone } from '../../../platform/ui/phone'
import { Waiting } from '../../../platform/ui/Waiting'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useIsInPanel } from '../../../shell/inspector'
import { useRegistry } from '../../../shell/registry'
import { NotesInPlace, useHeldNotes } from '../../../shell/thing'
import { seriesNotesQuery, stillThereQuery, writeOccurrenceNote } from '../api'
import { dayOf } from '../logic/dayOf'
import { headingsOf, type NoteHeading } from '../logic/headings'

/** What was said on this date of it, in a card of its own. `writing`: the cursor goes in. */
export function MeetingNotes({
  meeting: m,
  writing,
  line,
}: {
  meeting: MeetingOccurrence
  writing: boolean
  /** Opened for one line of them, from 0. */
  line: number | undefined
}) {
  const panel = useIsInPanel()
  const notes = useQuery(seriesNotesQuery(m.meetingId))
  const isShown = useIsShown()
  useHoldsBelow(isFirstRead(notes))
  return (
    <div
      className={`min-w-0 px-4 py-2 ${panel ? 'border-t border-line' : 'rounded-container border border-line bg-panel'}`}
    >
      {/* The cursor goes in them as they are drawn, which it cannot while they are hidden. */}
      {notes.data && isShown ? (
        <Held
          meeting={m}
          note={notes.data.find((n) => n.anchor?.occurrenceId === m.recurrenceId) ?? null}
          writing={writing}
          line={line}
        />
      ) : // Without them it is not known whether there is one, and a second must not be written.
      notes.isError ? (
        <BlockFailed what="notes" onRetry={() => void notes.refetch()} />
      ) : (
        <Waiting />
      )}
    </div>
  )
}

function Held({
  meeting: m,
  note,
  writing,
  line,
}: {
  meeting: MeetingOccurrence
  note: NoteResponse | null
  writing: boolean
  /** Opened for one line of them, from 0. */
  line: number | undefined
}) {
  const qc = useQueryClient()
  const today = useAccountToday()
  const on = dayOf(m, useTimeZone())
  const day = weekdayDay(on, today)
  // Four buttons share the line there; the weekday is at the top of the page.
  const phone = usePhone()
  const registry = useRegistry()
  const held = useHeldNotes(note, `${m.meetingId}@${m.recurrenceId}`, {
    create: (first, how) => writeOccurrenceNote(m.meetingId, m.recurrenceId, first, how),
    saved: (saved) =>
      qc.setQueryData(seriesNotesQuery(m.meetingId).queryKey, (was: NoteResponse[] = []) => [
        saved,
        ...was.filter((n) => n.id !== saved.id),
      ]),
  })
  // It was in the list and is not: deleted elsewhere, once the server says so.
  const { id, sending } = held.state
  const hasLeft = id !== null && note === null && !sending
  const there = useQuery({ ...stillThereQuery(id!), enabled: hasLeft })
  const isDeleted = hasLeft && isGone(there.error)
  const onDeleted = useEffectEvent(held.deletedElsewhere)
  useEffect(() => {
    if (isDeleted) onDeleted()
  }, [isDeleted])
  const heads = headingsOf(held.text)
  return (
    <NotesInPlace
      title={`${m.title}, ${day}`}
      notes={held}
      lineTasks={{ projectId: m.projectId, from: { type: 'meeting', id: m.meetingId } }}
      about={phone ? shortDay(on, today) : day}
      placeholder="Write what was said"
      // On a phone they are only shown: the keyboard would cover them.
      autoFocus={writing || (line !== undefined && !phone)}
      startLine={line}
      actions={(goTo) => (
        <>
          {note && note.words > 0 && (
            <span className="text-meta whitespace-nowrap text-muted max-lg:hidden">
              {note.words.toLocaleString('en-US')} {note.words === 1 ? 'word' : 'words'}
            </span>
          )}
          {heads.length > 0 && <Headings heads={heads} goTo={goTo} />}
          {note && (
            <Link
              to={registry.relationFor('note').to(note.id)}
              aria-label="Open in Notes"
              title="Open in Notes"
              className={ICON_BUTTON}
            >
              <OpenPageIcon size={16} aria-hidden="true" />
            </Link>
          )}
        </>
      )}
    />
  )
}

function Headings({
  heads,
  goTo,
}: {
  heads: readonly NoteHeading[]
  goTo: (offset: number) => void
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        aria-label="Go to a heading"
        title="Go to a heading"
        className={ICON_BUTTON}
      >
        <TreeIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
          {heads.map((h) => (
            <DropdownMenu.Item key={h.offset} onSelect={() => goTo(h.offset)} className={MENU_ITEM}>
              {h.words}
            </DropdownMenu.Item>
          ))}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
