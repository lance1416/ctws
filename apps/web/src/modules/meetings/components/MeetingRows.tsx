import type { MeetingListRow } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { Link } from 'react-router-dom'
import { weekdayDay } from '../../../platform/time/dates'
import { EditIcon, RepeatIcon } from '../../../platform/ui/icons'
import { OneLine } from '../../../platform/ui/OneLine'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { dayOf } from '../logic/dayOf'
import { everyWords } from '../api'
import { earlierTo, occurrenceTo } from './EarlierInSeries'

/** The project is the first to go where the table is narrow, then who is in it. */
const WIDE = '@max-[840px]/table:hidden'
const MIDDLE = '@max-[620px]/table:hidden'

/** Room for "Tue, Mar 14, 2028" and "15:00". */
export const MEETING_COLS =
  'grid-cols-[8.25rem_2.75rem_minmax(0,1fr)] @min-[620px]/table:grid-cols-[8.25rem_2.75rem_minmax(0,1.3fr)_minmax(0,1fr)] @min-[840px]/table:grid-cols-[8.25rem_2.75rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)]'
export const MEETING_HEADS = [
  ['Date'],
  ['Time'],
  ['Meeting'],
  ['With', MIDDLE],
  ['Project', WIDE],
] as const

const MONO = 'font-mono text-meta whitespace-nowrap tabular-nums'

/** Each meeting a row, a repeating one once; a card on a phone. */
export function MeetingRows({
  rows,
  toWrite,
}: {
  rows: readonly MeetingListRow[]
  /** They were held and have no notes: each offers to write them. */
  toWrite: boolean
}) {
  const phone = usePhone()
  const today = useAccountToday()
  const zone = useTimeZone()
  const Row = phone ? MeetingCard : MeetingLine
  return rows.map((m) => (
    <Row
      key={`${m.meetingId}@${m.recurrenceId}`}
      meeting={m}
      day={weekdayDay(dayOf(m, zone), today)}
      time={clockTime(new Date(m.startsAt), zone)}
      toWrite={toWrite}
    />
  ))
}

type RowProps = { meeting: MeetingListRow; day: string; time: string; toWrite: boolean }

const withWords = (m: MeetingListRow) => m.attendees.map((a) => a.name).join(', ')

/** That it repeats; one that is over no longer does. */
function Repeats({ meeting: m }: { meeting: MeetingListRow }) {
  if (m.rrule === null) return null
  const words = m.part === 'coming' ? everyWords(m.rrule) : 'Repeated'
  return (
    <span title={words} className="shrink-0 text-muted">
      <RepeatIcon size={12} aria-hidden="true" />
      <span className="sr-only">{words}</span>
    </span>
  )
}

/** What its one row leaves out of a series: the dates with no notes, or those held before it. */
const leftOut = (m: MeetingListRow, toWrite: boolean): string | null =>
  toWrite
    ? m.unwritten > 1
      ? `${m.unwritten} without notes`
      : null
    : m.earlier > 0
      ? `${m.earlier} earlier`
      : null

/** Straight into the occurrence's notes, the cursor in them. */
function Write({ meeting: m, day }: { meeting: MeetingListRow; day: string }) {
  return (
    <Link
      to={`${occurrenceTo(m)}&write=1`}
      aria-label={`Write the notes for ${m.title}, ${day}`}
      className="relative inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control border border-line-strong bg-panel px-2.5 text-meta font-medium text-ink hover:bg-hover max-lg:tap"
    >
      <EditIcon size={12} aria-hidden="true" />
      Write
    </Link>
  )
}

function MeetingLine({ meeting: m, day, time, toWrite }: RowProps) {
  const rest = leftOut(m, toWrite)
  const project = useEveryProject().data?.find((p) => p.id === m.projectId)
  return (
    <li
      data-meeting={m.meetingId}
      className={`relative grid min-h-10 items-center gap-x-3 border-b border-line px-3 last:border-b-0 hover:bg-hover ${MEETING_COLS}`}
    >
      <span className={`${MONO} ${m.part === 'coming' ? 'text-meeting-t' : 'text-muted'}`}>
        {day}
      </span>
      <span className={`${MONO} text-muted`}>{time}</span>
      <span className="flex min-w-0 items-center gap-2">
        {/* The whole row opens the meeting; its project and Write, above it, themselves. */}
        <Link
          to={occurrenceTo(m)}
          className="min-w-0 truncate text-ui font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          {m.title}
        </Link>
        <Repeats meeting={m} />
        {m.rrule !== null && m.part === 'coming' && (
          // Said by the icon where there is less room.
          <span
            aria-hidden="true"
            className="shrink-0 text-meta whitespace-nowrap text-muted max-xl:hidden @max-[840px]/table:hidden"
          >
            {everyWords(m.rrule)}
          </span>
        )}
        {rest && (
          <Link
            to={earlierTo(m)}
            aria-label={`${rest}, ${m.title}`}
            className="relative inline-flex h-6 shrink-0 items-center rounded-control text-meta whitespace-nowrap text-task-t hover:underline focus-visible:underline"
          >
            {rest}
          </Link>
        )}
        {toWrite && (
          <span className="ml-auto flex">
            <Write meeting={m} day={day} />
          </span>
        )}
      </span>
      <OneLine className={`text-ui text-ink ${MIDDLE}`}>{withWords(m)}</OneLine>
      <span className={`flex min-w-0 items-center gap-2 text-ui ${WIDE}`}>
        {project && (
          <>
            <ProjectSquare project={project} />
            <Link
              to={`/projects/${project.id}`}
              className="relative min-w-0 truncate text-ink hover:underline"
            >
              {project.name}
            </Link>
          </>
        )}
      </span>
    </li>
  )
}

/** A phone's card: the meeting and its day, then of a series what is not shown, then who is in it. */
function MeetingCard({ meeting: m, day, time, toWrite }: RowProps) {
  const rest = leftOut(m, toWrite)
  const every = !toWrite && m.rrule !== null && m.part === 'coming' ? everyWords(m.rrule) : null
  const people = <OneLine className="min-w-0 flex-1 text-meta text-muted">{withWords(m)}</OneLine>
  return (
    <li
      data-meeting={m.meetingId}
      className="relative flex min-h-15 items-center gap-3 border-b border-line px-3 py-2 last:border-b-0"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <Link
              to={occurrenceTo(m)}
              className="min-w-0 truncate text-row-head text-ink after:absolute after:inset-0 after:content-['']"
            >
              {m.title}
            </Link>
            <Repeats meeting={m} />
          </span>
          <span className={`${MONO} ${m.part === 'coming' ? 'text-meeting-t' : 'text-muted'}`}>
            {day}
          </span>
        </span>
        <span className="flex items-baseline gap-2">
          {every || rest ? (
            <span className="flex min-w-0 flex-1 gap-2 text-meta whitespace-nowrap text-muted">
              {every && (
                <span aria-hidden="true" className="truncate">
                  {every}
                </span>
              )}
              {rest && <span className="shrink-0">{rest}</span>}
            </span>
          ) : (
            people
          )}
          <span className={`${MONO} text-muted`}>{time}</span>
        </span>
        {(every || rest) && m.attendees.length > 0 && <span className="flex">{people}</span>}
      </span>
      {toWrite && <Write meeting={m} day={day} />}
    </li>
  )
}
