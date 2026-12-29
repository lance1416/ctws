import { idFrom, meetingId, type MeetingListRow, type MeetingOccurrence } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { addDays } from '@ctws/core/day'
import { linkWords } from '@ctws/core'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { MONTHS, shortDay, weekdayOf } from '../../../platform/time/dates'
import { BlockFailed } from '../../../platform/ui/Block'
import { BackIcon } from '../../../platform/ui/icons'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { dayColumn } from '../../../platform/ui/columns'
import { OneLine } from '../../../platform/ui/OneLine'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { FILTER_FROM, FilteredEmpty, SidebarFilter } from '../../../shell/layout'
import { earlierQuery, meetingPagesQuery, seriesQuery, wholeNotesQuery } from '../api'
import { dayOf } from '../logic/dayOf'
import { MEETINGS_ID } from '../logic/id'
import { noteKey, occurrenceKey, occurrenceTo } from './EarlierInSeries'

/** The least width of a row's day. */
const DAY_REM = 3.25

const ROW =
  'mx-1.5 grid min-h-11 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 rounded-control px-2 py-1.5 hover:bg-hover'

/**
 * The Meetings sidebar's list, as the page has it: each meeting once, a series at its next, or at
 * its last when it is over. What it has not read yet is behind "All N meetings", on the page. On a meeting's page, `?list=series` turns it into that series, every
 * occurrence by month.
 */
export function MeetingsSidebar() {
  const [params] = useSearchParams()
  const { id } = useParams()
  if (params.get('list') === 'series' && id) return <Series id={id} />
  return <Everything />
}

/** A row: a meeting at one of its days. */
type At = Pick<MeetingListRow, 'meetingId' | 'recurrenceId' | 'startsAt' | 'title'>

function Everything() {
  const zone = useTimeZone()
  const today = useAccountToday()
  const [typed, setTyped] = useState('')
  const text = typed.trim()
  const { id } = useParams()
  const meetings = useInfiniteQuery(meetingPagesQuery(text ? { q: text } : {}))
  const first = meetings.data?.pages[0]
  const rows = meetings.data?.pages.flatMap((p) => p.meetings) ?? []
  const coming: At[] = rows.filter((m) => m.part === 'coming')
  const past: At[] = rows.filter((m) => m.part === 'past')
  const comingDay = (m: At) => {
    const day = dayOf(m, zone)
    if (day === today) return 'Today'
    return day > today && day <= addDays(today, 6) ? weekdayOf(day, true) : shortDay(day, today)
  }
  const pastDay = (m: At) => shortDay(dayOf(m, zone), today)
  const dayWidth = dayColumn([...coming.map(comingDay), ...past.map(pastDay)], DAY_REM)
  // Each meeting is here once, whichever of its days is open.
  const isOpen = (m: At) => m.meetingId === id
  return (
    <>
      {((first?.all ?? 0) > FILTER_FROM || typed) && (
        <SidebarFilter what="meetings" value={typed} onChange={setTyped} />
      )}
      <nav
        aria-label="Meetings"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 *:shrink-0"
      >
        {isUnread(meetings) && (
          <BlockFailed what="meetings" onRetry={() => void meetings.refetch()} />
        )}
        {first && rows.length === 0 && text !== '' && (
          <FilteredEmpty typed={typed} onClear={() => setTyped('')} />
        )}
        {coming.length > 0 && (
          <section aria-label="Coming">
            <h3 className="px-3.5 pt-1 pb-1 text-meta text-muted">Coming</h3>
            <ul className="flex flex-col gap-px">
              {coming.map((m) => {
                const start = new Date(m.startsAt)
                return (
                  <li key={m.meetingId} data-meeting-row={m.meetingId}>
                    <Link
                      to={occurrenceTo(m)}
                      aria-current={isOpen(m) ? 'page' : undefined}
                      className={`${ROW} ${isOpen(m) ? 'bg-select' : ''}`}
                    >
                      <span
                        style={dayWidth}
                        className="flex flex-col font-mono text-meta leading-4 whitespace-nowrap tabular-nums"
                      >
                        <span className="text-meeting-t">{comingDay(m)}</span>
                        <span className="text-muted">{clockTime(start, zone)}</span>
                      </span>
                      <OneLine className="text-ui text-ink">{m.title}</OneLine>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {past.length > 0 && (
          <section aria-label="Past" className="mt-2">
            <h3 className="px-3.5 pt-1 pb-1 text-meta text-muted">Past</h3>
            <ul className="flex flex-col gap-px">
              {past.map((m) => (
                <li key={m.meetingId} data-meeting-row={m.meetingId}>
                  <Link
                    to={occurrenceTo(m)}
                    aria-current={isOpen(m) ? 'page' : undefined}
                    className={`${ROW} ${isOpen(m) ? 'bg-select' : ''}`}
                  >
                    <span
                      style={dayWidth}
                      className="font-mono text-meta whitespace-nowrap text-muted tabular-nums"
                    >
                      {pastDay(m)}
                    </span>
                    <OneLine className="text-ui text-muted">{m.title}</OneLine>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {meetings.hasNextPage && first && (
          <Link
            to={`/${MEETINGS_ID}${text ? `?${new URLSearchParams({ q: text })}` : ''}`}
            className="mx-1.5 mt-1 flex h-8 items-center rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink"
          >
            All {first.total.toLocaleString('en-US')} meetings
          </Link>
        )}
      </nav>
    </>
  )
}

/** One series in full: its next one, then every one held, by month, each with its note. */
function Series({ id }: { id: string }) {
  const today = useAccountToday()
  const zone = useTimeZone()
  const series = idFrom(meetingId, id)
  const [params] = useSearchParams()
  const next = useQuery(seriesQuery(series, today))
  const earlier = useQuery(earlierQuery(series, today))
  const notes = useQuery(wholeNotesQuery(series))
  const at = params.get('at')
  const isOpen = (o: MeetingOccurrence) => o.meetingId === id && o.recurrenceId === at
  const rows = [
    ...(next.data && dayOf(next.data, zone) >= today ? [next.data] : []),
    ...(earlier.data ?? []),
  ]
  const months = new Map<string, MeetingOccurrence[]>()
  for (const o of rows) {
    const key = dayOf(o, zone).slice(0, 7)
    months.set(key, [...(months.get(key) ?? []), o])
  }
  const first = (o: MeetingOccurrence) => {
    const key = occurrenceKey(o.meetingId, o.recurrenceId)
    const body = notes.data?.find((n) => noteKey(n) === key)?.body
    return body ? (linkWords(body.replace(/^#+\s+/gm, '')).split(/(?<=[.!?。])\s/)[0] ?? '') : ''
  }
  const title = next.data?.title ?? earlier.data?.[0]?.title ?? ''
  return (
    <nav
      aria-label={`${title} series`}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 *:shrink-0"
    >
      <div className="mx-1.5 mb-1 flex h-8 items-center gap-1.5">
        <Link
          to={at ? `/${MEETINGS_ID}/${id}?at=${encodeURIComponent(at)}` : `/${MEETINGS_ID}`}
          aria-label="All meetings"
          className={ICON_BUTTON}
        >
          <BackIcon size={16} aria-hidden="true" />
        </Link>
        <OneLine className="flex-1 text-ui font-medium text-ink">{title}</OneLine>
        <span className="pr-1.5 text-meta text-muted tabular-nums">{rows.length}</span>
      </div>
      {[...months].map(([month, list]) => (
        <section key={month} aria-label={MONTH_NAMES[Number(month.slice(5, 7)) - 1]}>
          <h3 className="px-3.5 pt-2 pb-1 text-meta text-muted">
            {MONTH_NAMES[Number(month.slice(5, 7)) - 1]}
            {month.slice(0, 4) !== today.slice(0, 4) ? ` ${month.slice(0, 4)}` : ''}
          </h3>
          <ul className="flex flex-col gap-px">
            {list.map((o) => (
              <li key={occurrenceKey(o.meetingId, o.recurrenceId)}>
                <Link
                  to={`${occurrenceTo(o)}&list=series`}
                  aria-current={isOpen(o) ? 'page' : undefined}
                  className={`${ROW} ${isOpen(o) ? 'bg-select' : ''}`}
                >
                  <span
                    style={dayColumn([], DAY_REM)}
                    className={`font-mono text-meta tabular-nums ${o === rows[0] && dayOf(o, zone) >= today ? 'text-meeting-t' : 'text-muted'}`}
                  >
                    {MONTHS[Number(dayOf(o, zone).slice(5, 7)) - 1]}{' '}
                    {Number(dayOf(o, zone).slice(8, 10))}
                  </span>
                  <span className="line-clamp-2 text-ui text-ink">
                    {o === rows[0] && dayOf(o, zone) >= today ? 'Next' : first(o) || 'No notes'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
