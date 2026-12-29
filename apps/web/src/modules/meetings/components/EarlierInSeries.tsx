import type { MeetingId, MeetingOccurrence, NoteResponse } from '@ctws/contracts'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { shortDay, ymd } from '../../../platform/time/dates'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { dayColumn } from '../../../platform/ui/columns'
import { boxed } from '../../../platform/ui/formStyles'
import { ForwardIcon, KIND_ICON, RepeatIcon } from '../../../platform/ui/icons'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useRegistry } from '../../../shell/registry'
import { earlierQuery, occurrenceQuery, wholeNotesQuery } from '../api'
import { said } from '../logic/said'
import { dayOf } from '../logic/dayOf'
import { MEETINGS_ID } from '../logic/id'

/** The block shows this many before "All N earlier meetings". */
const SHOWN = 3

/** What tells one occurrence of a series and its parts from another. */
export const occurrenceKey = (meetingId: string, recurrenceId: string) =>
  `${meetingId}@${recurrenceId}`

/** The note's occurrence, by `occurrenceKey`; null for one that is the series' own. */
export const noteKey = (n: NoteResponse) =>
  n.anchor?.occurrenceId ? occurrenceKey(n.anchor.id, n.anchor.occurrenceId) : null

/** Where one occurrence opens. */
export const occurrenceTo = (m: Pick<MeetingOccurrence, 'meetingId' | 'recurrenceId'>) =>
  `/${MEETINGS_ID}/${m.meetingId}?${new URLSearchParams({ at: m.recurrenceId })}`

const EARLIER = '#earlier'

/** One occurrence with the rest of its series: in the sidebar, or on its page where that is away. */
export const earlierTo = (m: Pick<MeetingOccurrence, 'meetingId' | 'recurrenceId'>) =>
  `${occurrenceTo(m)}&list=series${EARLIER}`

/**
 * The series' notes that no meeting shows: the date they were written on is no longer one of the
 * series, or is cancelled. Nothing else leads to them from here.
 */
function useOtherNotes(
  m: MeetingOccurrence,
  listed: readonly MeetingOccurrence[],
  notes: readonly NoteResponse[],
): NoteResponse[] {
  const shown = new Set([m, ...listed].map((o) => occurrenceKey(o.meetingId, o.recurrenceId)))
  // One note to a date shows on its meeting.
  const taken = new Set<string>()
  const rest = notes.filter((n) => {
    const at = noteKey(n)
    if (!at || !shown.has(at) || taken.has(at)) return true
    taken.add(at)
    return false
  })
  // A date not listed here, a later one or one that is gone: each is asked about.
  const elsewhere = new Map(
    rest.flatMap((n) => {
      const key = noteKey(n)
      return key && !shown.has(key) ? [[key, n.anchor!] as const] : []
    }),
  )
  const asked = [...elsewhere]
  const found = useQueries({
    queries: asked.map(([, a]) => occurrenceQuery(a.id as MeetingId, a.occurrenceId!)),
  })
  const gone = new Set(asked.filter((_, i) => found[i]!.data === null).map(([key]) => key))
  return rest.filter((n) => {
    const at = noteKey(n)
    return !at || shown.has(at) || gone.has(at)
  })
}

/**
 * The occurrences before this one, latest first, each with two lines of its notes. Only the latest
 * few show; the rest are the sidebar's. Under them, on their own, the notes no meeting shows, all
 * of them: one can be of a later date. The search looks through every note of the series.
 */
export function EarlierInSeries({ meeting: m }: { meeting: MeetingOccurrence }) {
  const zone = useTimeZone()
  const registry = useRegistry()
  const earlier = useQuery(earlierQuery(m.meetingId, dayOf(m, zone)))
  const notes = useQuery(wholeNotesQuery(m.meetingId))
  const today = useAccountToday()
  const [asked, setAsked] = useState('')
  const rows = earlier.data ?? []
  const block = useRef<HTMLDivElement>(null)
  const wanted = useLocation().hash === EARLIER
  const read = earlier.isSuccess && notes.isSuccess
  // The sidebar holds the series from 1280; below that it is away, and the page goes to it here.
  useEffect(() => {
    if (wanted && read && !window.matchMedia('(min-width: 1280px)').matches)
      block.current?.scrollIntoView({ block: 'start' })
  }, [wanted, read])
  // Until the earlier meetings are read, their notes would pass for ones with no meeting.
  const others = useOtherNotes(m, rows, earlier.isSuccess ? (notes.data ?? []) : [])
  if (others.length === 0 && (!m.rrule || (earlier.isSuccess && rows.length === 0))) return null
  const noteOf = (o: MeetingOccurrence) =>
    notes.data?.find((n) => noteKey(n) === occurrenceKey(o.meetingId, o.recurrenceId)) ?? null
  const words = asked.trim().toLocaleLowerCase()
  const says = (note: NoteResponse | null) => (note?.body ?? '').toLocaleLowerCase().includes(words)
  const found = words ? rows.filter((o) => says(noteOf(o))) : rows.slice(0, SHOWN)
  const foundOthers = words ? others.filter(says) : others
  const first = rows.at(-1)
  const dayOfNote = (n: NoteResponse) =>
    n.heldAt
      ? ymd(new Date(n.heldAt), zone)
      : (n.anchor?.occurrenceId?.slice(0, 10) ?? ymd(new Date(n.createdAt), zone))
  const shown = (day: string) => shortDay(day, today)
  const width = dayColumn(
    [...found.map((o) => dayOf(o, zone)), ...foundOthers.map(dayOfNote)].map(shown),
    3.25,
  ).minWidth
  const hasEarlier = rows.length > 0 || earlier.isError
  const none = <li className="px-4 py-2 text-ui text-muted">No notes in this series say that.</li>
  const search = rows.length + others.length > SHOWN && (
    <input
      type="search"
      aria-label="Search these notes"
      placeholder="Search these notes"
      value={asked}
      onChange={(e) => setAsked(e.target.value)}
      // On a phone a line of its own under the name, the width of the block.
      className={`${boxed} h-7 w-56 max-lg:mr-1.5 max-lg:w-full`}
    />
  )
  return (
    <div ref={block} className="flex scroll-mt-4 flex-col gap-4">
      {hasEarlier && (
        <Block
          badge={{ icon: RepeatIcon, tint: 'bg-hover text-muted' }}
          title="Earlier in this series"
          count={rows.length}
          actions={search}
        >
          {earlier.isError ? (
            <BlockFailed what="earlier meetings" onRetry={() => void earlier.refetch()} />
          ) : (
            <ol className={LIST}>
              {found.map((o) => {
                const note = noteOf(o)
                return (
                  <Row
                    key={occurrenceKey(o.meetingId, o.recurrenceId)}
                    to={occurrenceTo(o)}
                    earlier={o.recurrenceId}
                    day={shown(dayOf(o, zone))}
                    width={width}
                    noted={note !== null}
                  >
                    {note ? said(note.body) : o === first ? 'First meeting, no notes' : 'No notes'}
                  </Row>
                )
              })}
              {found.length === 0 && none}
            </ol>
          )}
          {!words && rows.length > SHOWN && (
            <Link
              to={`/${MEETINGS_ID}/${m.meetingId}?${new URLSearchParams({ at: m.recurrenceId, list: 'series' })}`}
              // Its words start where the dates above do.
              className="flex h-9 max-lg:h-11 items-center justify-between border-t border-line px-4 text-ui text-muted hover:bg-hover hover:text-ink"
            >
              All {rows.length} earlier meetings
              <ForwardIcon size={14} aria-hidden="true" />
            </Link>
          )}
        </Block>
      )}
      {others.length > 0 && (foundOthers.length > 0 || !hasEarlier) && (
        <Block
          kind="note"
          title="Other notes"
          count={others.length}
          actions={!hasEarlier && search}
        >
          <ol className={LIST}>
            {foundOthers.map((n) => (
              <Row
                key={n.id}
                to={registry.relationFor('note').to(n.id)}
                day={shown(dayOfNote(n))}
                width={width}
                noted
              >
                <span className="block text-meta text-muted">No meeting on this date</span>
                {said(n.body)}
              </Row>
            ))}
            {foundOthers.length === 0 && none}
          </ol>
        </Block>
      )}
    </div>
  )
}

const LIST = 'flex flex-col py-1.5 [&>li:last-of-type>.thread]:hidden'

/** One line of the list: its day, whether it has notes, and two lines of them. */
function Row({
  to,
  earlier,
  day,
  width,
  noted,
  children,
}: {
  to: string
  /** The meeting it is, where it is one. */
  earlier?: string
  day: string
  /** The day column's, as wide as the widest of them. */
  width: string
  noted: boolean
  children: ReactNode
}) {
  return (
    <li className="relative">
      {/* The thread from one to the next; the last has none. */}
      <span
        aria-hidden="true"
        // Under the mark, past the day: in the day's face, which its width is in.
        className="thread absolute top-9 -bottom-2 w-px bg-line font-mono text-meta"
        style={{ left: `calc(1rem + ${width} + 0.625rem + 11.5px)` }}
      />
      <Link
        to={to}
        data-earlier={earlier}
        className="relative grid grid-cols-[auto_24px_minmax(0,1fr)] items-start gap-x-2.5 px-4 py-2 text-ui hover:bg-hover max-lg:min-h-11 max-lg:items-center"
      >
        <time
          style={{ minWidth: width }}
          className="pt-0.5 font-mono text-meta whitespace-nowrap text-muted tabular-nums"
        >
          {day}
        </time>
        <span
          aria-hidden="true"
          className={`inline-grid size-6 place-items-center rounded-control ${
            noted ? 'bg-note-bg text-note' : 'bg-hover text-muted'
          }`}
        >
          <KIND_ICON.note size={14} />
        </span>
        <span className="line-clamp-2 min-w-0 text-ink">{children}</span>
      </Link>
    </li>
  )
}
