import { addDays } from '@ctws/core/day'
import { clockTime } from '@ctws/core/clock'
import type { MeetingOccurrence } from '@ctws/contracts'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { shortDay, weekdayOf, ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { AllOfThem } from '../../../platform/ui/AllOfThem'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { dayColumn } from '../../../platform/ui/columns'
import { JoinIcon, KIND_ICON, PlacesIcon } from '../../../platform/ui/icons'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { Offer, useRowsThatFit } from '../../../shell/workbench'
import { meetingPagesQuery, meetingsQuery } from '../api'
import { AmongContext, OpensBeside } from '../../../shell/inspector'
import { occurrenceTo } from '../components/EarlierInSeries'
import { joinLink } from '../logic/meetingPlace'

/** How far ahead it looks: a fortnight holds the next few of a busy or a quiet week. */
const AHEAD_DAYS = 13
/** The meetings after the next, one line each. */
const ROW_PX = 30
const MOST = 4

/**
 * The workbench's next meetings: the next one on a card, the ones after it a line each. One under
 * way is still next until it ends.
 */
export function NextMeetings() {
  const today = useAccountToday()
  const zone = useTimeZone()
  const now = useNow()
  const meetings = useQuery(meetingsQuery({ from: today, to: addDays(today, AHEAD_DAYS) }))
  const [later, fits] = useRowsThatFit(ROW_PX, MOST, 0, true)
  // The link opens the page of meetings, where a repeating one is one row under Coming: its number
  // is that one.
  const every = useInfiniteQuery(meetingPagesQuery({})).data?.pages[0]?.coming
  const coming = (meetings.data ?? []).filter((m) => new Date(m.endsAt) > now)
  const [next, ...after] = coming
  const when = (m: MeetingOccurrence) => {
    const day = ymd(new Date(m.startsAt), zone)
    // Today and Tomorrow by name, a weekday within the week, past it a date.
    return {
      day:
        day === today
          ? 'Today'
          : day === addDays(today, 1)
            ? 'Tomorrow'
            : day <= addDays(today, 6)
              ? weekdayOf(day, true)
              : shortDay(day, today),
      time: clockTime(new Date(m.startsAt), zone),
    }
  }
  const dayWidth = dayColumn(
    coming.map((m) => when(m).day),
    4.25,
  )
  return (
    <Block
      kind="meeting"
      title="Next meetings"
      empty={meetings.data !== undefined && !next ? 'No meetings in the next 14 days.' : null}
      offer={<Offer kind="meeting" label="New meeting" />}
      actions={
        after.length > fits && every !== undefined && <AllOfThem to="/meetings" count={every} />
      }
      keepsSize
    >
      {isUnread(meetings) ? (
        <BlockFailed what="meetings" onRetry={() => void meetings.refetch()} />
      ) : !next ? (
        <SkeletonRows rows={2} />
      ) : (
        <AmongContext.Provider
          value={[next, ...after.slice(0, fits)].map((m) => ({
            type: 'meeting',
            id: m.meetingId,
            at: m.recurrenceId,
          }))}
        >
          {' '}
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3 py-2.5">
            <NextOne meeting={next} when={when(next)} dayWidth={dayWidth} />
            <ul ref={later} className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {after.slice(0, fits).map((m) => {
                const w = when(m)
                return (
                  <li key={`${m.meetingId}@${m.recurrenceId}`}>
                    <OpensBeside
                      thing={{ type: 'meeting', id: m.meetingId, at: m.recurrenceId }}
                      to={occurrenceTo(m)}
                      data-next-meeting={m.meetingId}
                      className="grid h-7.5 grid-cols-[auto_44px_minmax(0,1fr)] items-center gap-x-2.5 rounded-control px-2.5 hover:bg-hover max-lg:h-11"
                    >
                      <span
                        style={dayWidth}
                        className="font-mono text-meta whitespace-nowrap text-muted"
                      >
                        {w.day}
                      </span>
                      <span className="font-mono text-meta text-muted">{w.time}</span>
                      <span className="truncate text-ui text-ink">{m.title}</span>
                    </OpensBeside>
                  </li>
                )
              })}
            </ul>
          </div>
        </AmongContext.Provider>
      )}
    </Block>
  )
}

/** The next meeting, on its card: when, what, where, and the way in and to its notes. */
function NextOne({
  meeting: m,
  when,
  dayWidth,
}: {
  meeting: MeetingOccurrence
  when: { day: string; time: string }
  /** As wide as the days of the lines under it, so they line up. */
  dayWidth: CSSProperties
}) {
  const join = joinLink(m.joinUrl, m.location)
  return (
    <div
      data-next-meeting-card={m.meetingId}
      className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 rounded-container bg-meeting-bg p-2.5"
    >
      <span
        style={dayWidth}
        className="flex flex-col font-mono text-meta font-medium whitespace-nowrap text-meeting-t"
      >
        <span>{when.day}</span>
        <span>{when.time}</span>
      </span>
      <span className="flex min-w-0 flex-col">
        <OpensBeside
          thing={{ type: 'meeting', id: m.meetingId, at: m.recurrenceId }}
          to={occurrenceTo(m)}
          className="truncate text-ui font-medium text-ink hover:underline max-lg:py-3"
        >
          {m.title}
        </OpensBeside>
        {m.location && !join?.startsWith(m.location) && (
          <span className="inline-flex min-w-0 items-center gap-1 text-meta text-muted">
            <PlacesIcon size={12} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{m.location}</span>
          </span>
        )}
      </span>
      <span />
      <span className="flex gap-1.5">
        {join && (
          <a
            href={join}
            target="_blank"
            rel="noreferrer"
            className={`${BUTTON.small} h-7 px-2.5 text-meta`}
          >
            <JoinIcon size={14} aria-hidden="true" />
            Join
          </a>
        )}
        <Link to={`${occurrenceTo(m)}&write=1`} className={`${BUTTON.small} h-7 px-2.5 text-meta`}>
          <KIND_ICON.note size={14} aria-hidden="true" />
          Notes
        </Link>
      </span>
    </div>
  )
}
