import type { MeetingListRow } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { Link } from 'react-router-dom'
import { weekdayDay } from '../../../platform/time/dates'
import { EditIcon, RepeatIcon } from '../../../platform/ui/icons'
import { OneLine } from '../../../platform/ui/OneLine'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import { meFirst, personName } from '../../../shell/teams'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { dayOf } from '../logic/dayOf'
import { placeText } from '../logic/meetingPlace'
import { lasted } from '../../../platform/time/lengths'
import { everyWords } from '../api'
import { earlierPath } from '../logic/id'
import { occurrenceTo } from './EarlierInSeries'

/** Where the table is narrow the place joins the title, then the project goes, then who is in it. */
const WIDEST = 'max-xl:hidden @max-[840px]/table:hidden'
const BY_TITLE = 'xl:@min-[840px]/table:hidden'
const WIDE = '@max-[840px]/table:hidden'
const MIDDLE = '@max-[620px]/table:hidden'

/** Room for "Tue, Mar 14, 2028" and "15:00 1 h 30 min". */
export const MEETING_COLS =
  'grid-cols-[8.25rem_7rem_minmax(0,1fr)] @min-[620px]/table:grid-cols-[8.25rem_7rem_minmax(0,1.3fr)_minmax(0,1fr)] @min-[840px]/table:grid-cols-[8.25rem_7rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)] xl:@min-[840px]/table:grid-cols-[8.25rem_7rem_minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,0.7fr)]'
/** The same, with room at the end for Write. */
export const MEETING_COLS_TO_WRITE =
  'grid-cols-[8.25rem_7rem_minmax(0,1fr)_4.75rem] @min-[620px]/table:grid-cols-[8.25rem_7rem_minmax(0,1.3fr)_minmax(0,1fr)_4.75rem] @min-[840px]/table:grid-cols-[8.25rem_7rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.7fr)_4.75rem] xl:@min-[840px]/table:grid-cols-[8.25rem_7rem_minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,0.7fr)_4.75rem]'
export const MEETING_HEADS = [
  ['Date'],
  ['Time'],
  ['Meeting'],
  ['Place', WIDEST],
  ['With', MIDDLE],
  ['Project', WIDE],
] as const
/** The same, with a name for Write's column. */
export const MEETING_HEADS_TO_WRITE = [...MEETING_HEADS, ['Notes', undefined, true]] as const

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
  const dayWords = (day: string) => (day === today ? 'Today' : weekdayDay(day, today))
  return rows.map((m) => (
    <Row
      key={`${m.meetingId}@${m.recurrenceId}`}
      meeting={m}
      day={dayWords(dayOf(m, zone))}
      time={clockTime(new Date(m.startsAt), zone)}
      toWrite={toWrite}
    />
  ))
}

type RowProps = { meeting: MeetingListRow; day: string; time: string; toWrite: boolean }

function useWithWords(m: MeetingListRow): string {
  const me = useMe().data?.id
  if (!m.members) return [...m.attendees, ...m.deletedAttendees].map((a) => a.name).join(', ')
  if (m.members.wholeTeam) return 'Whole team'
  return meFirst(m.members.people, me)
    .map((p) => personName(p, me))
    .join(', ')
}

/** One that is over no longer repeats. */
const repeatWords = (m: MeetingListRow) =>
  m.rrule === null ? null : m.part === 'coming' ? everyWords(m.rrule) : 'Repeated'

function Repeats({ meeting: m }: { meeting: MeetingListRow }) {
  const words = repeatWords(m)
  if (words === null) return null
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
  const repeats = repeatWords(m)
  const withWords = useWithWords(m)
  const rest = leftOut(m, toWrite)
  const project = useEveryProject().data?.find((p) => p.id === m.projectId)
  return (
    <div
      role="row"
      data-meeting={m.meetingId}
      className={`relative grid min-h-10 items-center gap-x-3 border-b border-line px-3 last:border-b-0 hover:bg-hover ${toWrite ? MEETING_COLS_TO_WRITE : MEETING_COLS}`}
    >
      <span
        role="cell"
        className={`${MONO} ${m.part === 'coming' ? 'text-meeting-t' : 'text-muted'}`}
      >
        {day}
      </span>
      <span
        role="cell"
        className="flex min-w-0 items-baseline gap-2 text-meta whitespace-nowrap text-muted"
      >
        <span className={MONO}>{time}</span>
        {lasted(m.durationMinutes)}
      </span>
      <span role="rowheader" className="flex min-w-0 flex-col py-1.5">
        {/* The whole row opens the meeting; its project and Write, above it, themselves. */}
        <Link
          to={occurrenceTo(m)}
          title={m.title}
          className="line-clamp-2 text-ui font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          {m.title}
        </Link>
        <span className="flex min-w-0 items-center gap-2 text-meta text-muted empty:hidden">
          {repeats && (
            <span className="flex min-w-0 items-center gap-1.5">
              <RepeatIcon size={12} aria-hidden="true" className="shrink-0" />
              <OneLine>{repeats}</OneLine>
            </span>
          )}
          {rest && (
            <Link
              to={earlierPath(m.meetingId, m.recurrenceId)}
              aria-label={`${rest}, ${m.title}`}
              className="relative inline-flex h-6 shrink-0 items-center rounded-control text-meta whitespace-nowrap text-task-t hover:underline focus-visible:underline"
            >
              {rest}
            </Link>
          )}
          {/* Cut before the title is. */}
          {m.location && (
            <OneLine className={`min-w-0 shrink-[999] ${BY_TITLE}`}>
              {placeText(m.location)}
            </OneLine>
          )}
        </span>
      </span>
      <span role="cell" className={`flex min-w-0 ${WIDEST}`}>
        <OneLine className="text-ui text-muted">{m.location ? placeText(m.location) : ''}</OneLine>
      </span>
      <span role="cell" className={`flex min-w-0 ${MIDDLE}`}>
        <OneLine className="text-ui text-ink">{withWords}</OneLine>
      </span>
      <span role="cell" className={`flex min-w-0 items-center gap-2 text-ui ${WIDE}`}>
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
      {toWrite && (
        <span role="cell" className="flex justify-end">
          <Write meeting={m} day={day} />
        </span>
      )}
    </div>
  )
}

/** A phone's card: the meeting and its day; of a series what is not shown; who; where and for what. */
function MeetingCard({ meeting: m, day, time, toWrite }: RowProps) {
  const withWords = useWithWords(m)
  const rest = leftOut(m, toWrite)
  const every = !toWrite && m.rrule !== null && m.part === 'coming' ? everyWords(m.rrule) : null
  const project = useEveryProject().data?.find((p) => p.id === m.projectId)
  const lines = [
    (every || rest) && (
      <>
        {every && (
          <span aria-hidden="true" className="truncate">
            {every}
          </span>
        )}
        {rest && <span className="shrink-0">{rest}</span>}
      </>
    ),
    withWords !== '' && <OneLine className="min-w-0">{withWords}</OneLine>,
    (m.location || project) && (
      // The place on a line of its own where the two do not fit on one.
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-2 gap-y-0.5">
        {m.location && <OneLine className="max-w-full">{placeText(m.location)}</OneLine>}
        {project && (
          <span className="flex max-w-full min-w-0 shrink-0 items-center gap-1.5">
            <ProjectSquare project={project} />
            <OneLine className="min-w-0">{project.name}</OneLine>
          </span>
        )}
      </span>
    ),
  ].filter(Boolean)
  return (
    <li
      data-meeting={m.meetingId}
      className="relative flex min-h-15 items-center gap-3 border-b border-line px-3 py-2 last:border-b-0"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <Link
              to={occurrenceTo(m)}
              className="line-clamp-2 min-w-0 text-row-head text-ink after:absolute after:inset-0 after:content-['']"
            >
              {m.title}
            </Link>
            <Repeats meeting={m} />
          </span>
          <span className={`${MONO} ${m.part === 'coming' ? 'text-meeting-t' : 'text-muted'}`}>
            {day}
          </span>
        </span>
        {(lines.length > 0 ? lines : [null]).map((line, i) => (
          <span key={i} className="flex items-baseline gap-2 text-meta text-muted">
            <span className="flex min-w-0 flex-1 gap-2 whitespace-nowrap">{line}</span>
            {i === 0 && (
              <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
                <span className={MONO}>{time}</span>
                {lasted(m.durationMinutes)}
              </span>
            )}
          </span>
        ))}
      </span>
      {toWrite && <Write meeting={m} day={day} />}
    </li>
  )
}
