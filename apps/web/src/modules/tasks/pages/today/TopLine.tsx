import { addDays } from '@ctws/core/day'
import { clockTime } from '@ctws/core/clock'
import { weekdayOf, ymd } from '../../../../platform/time/dates'
import { Link } from 'react-router-dom'
import { BUTTON, UNDERLINE } from '../../../../platform/ui/buttonStyles'
import { focusBlock } from '../../../../platform/ui/focusAfter'
import { FlagIcon, KIND_ICON, RetryIcon } from '../../../../platform/ui/icons'
import { OpensBeside } from '../../../../shell/inspector'
import { useRegistry } from '../../../../shell/registry'
import { LATE_TASKS, useLateCount } from '../../hooks/useLate'

/**
 * Over everything on Today: how much its late list has, null while that is not known, or what is late
 * and waits for the day it is planned for; and the next meeting of the week to come. A late task in
 * another list says so there.
 */
export function TopLine({
  late,
  later,
  now,
  zone,
}: {
  late: number | null
  later: number | null
  now: Date
  zone: string
}) {
  const all = useLateCount()
  return (
    <div
      data-today-line
      className="flex min-h-7 min-w-0 items-center gap-4 text-ui max-lg:min-h-11 max-lg:flex-wrap max-lg:gap-y-0"
    >
      {late !== null && late > 0 && (
        <button
          type="button"
          onClick={() => focusBlock('Late')}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control bg-stop-bg px-2 font-medium text-stop-t max-lg:tap"
        >
          <FlagIcon size={14} aria-hidden="true" />
          {late} late
        </button>
      )}
      {late === 0 && all === 0 && <span className="shrink-0 text-muted">No late tasks</span>}
      {late === 0 && later !== null && later > 0 && (
        <Link to={LATE_TASKS} className={`text-ink ${UNDERLINE} max-lg:tap`}>
          {later === 1 ? '1 late task is' : `${later} late tasks are`} planned for later
        </Link>
      )}
      <NextMeeting now={now} zone={zone} />
    </div>
  )
}

/** How long until then: "in 40 min", "in 3 h". */
function until(from: Date, to: Date) {
  const minutes = Math.ceil((to.getTime() - from.getTime()) / 60_000)
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.floor(minutes / 60)} h`
}

/** The next meeting, or the one under way, as the calendar's providers have it. */
function NextMeeting({ now, zone }: { now: Date; zone: string }) {
  const today = ymd(now, zone)
  const range = { from: today, to: addDays(today, 6) }
  // The registry is fixed for the app's life: each provider's hook is called in the same order.
  const results = useRegistry().calendar.map((p) => p.useEntries(range))
  const Meeting = KIND_ICON.meeting
  const failed = results.filter((r) => r.isError)
  if (failed.length > 0)
    return (
      <span className="flex min-w-0 items-center gap-2 text-stop-t">
        Couldn’t load meetings
        <button
          type="button"
          onClick={() => failed.forEach((r) => r.retry())}
          className={`${BUTTON.small} h-7 px-2.5 text-meta`}
        >
          <RetryIcon size={14} aria-hidden="true" />
          Try again
        </button>
      </span>
    )
  const [next] = results
    .flatMap((r) => r.entries)
    .filter((e) => e.type === 'meeting' && e.startsAt && new Date(e.endsAt ?? e.startsAt) > now)
    .sort((a, b) => a.startsAt!.localeCompare(b.startsAt!))
  if (!next?.startsAt) {
    if (results.some((r) => r.isPending)) return null
    return <span className="min-w-0 truncate text-muted">No meetings in the next 7 days</span>
  }
  const start = new Date(next.startsAt)
  const underWay = start <= now
  const day = ymd(start, zone)
  const time = clockTime(start, zone)
  const when = underWay
    ? `Now, until ${clockTime(new Date(next.endsAt ?? next.startsAt), zone)}`
    : day === today
      ? time
      : `${day === addDays(today, 1) ? 'Tomorrow' : weekdayOf(day, true)} ${time}`
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Meeting size={16} aria-hidden="true" className="shrink-0 text-meeting-t" />
      <span className="text-muted max-lg:sr-only">Next</span>
      <span className="shrink-0 font-mono whitespace-nowrap text-meeting-t">{when}</span>
      {!underWay && day === today && (
        <span className="shrink-0 whitespace-nowrap text-muted max-sm:hidden">
          {until(now, start)}
        </span>
      )}
      <OpensBeside
        thing={{
          type: 'meeting',
          id: next.id,
          ...(next.recurrenceId ? { at: next.recurrenceId } : {}),
        }}
        to={next.to}
        data-next-meeting={next.id}
        className="min-w-0 truncate text-ink underline decoration-line-strong underline-offset-2 max-lg:py-3"
      >
        {next.title}
      </OpensBeside>
    </span>
  )
}
