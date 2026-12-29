import type { MeetingOccurrence, PersonId } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { addDays } from '@ctws/core/day'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { OneLine } from '../../../platform/ui/OneLine'
import { shortDay, weekdayOf, ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { useTimeZone } from '../../../shell/auth'
import type { OwnThings } from '../../../shell/contract'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { DurationIcon, PlacesIcon } from '../../../platform/ui/icons'
import { meetingsWithQuery } from '../api'
import { MEETINGS_ID } from '../logic/id'

/** Starts what the block will read, when its page is opened. */
export function prefetchMeetingsWith(qc: QueryClient, personId: PersonId): void {
  void qc.prefetchQuery(meetingsWithQuery(personId))
}

/**
 * Every meeting a person is in, as the page of meetings lists them: those to come first, each
 * series once at its next occurrence, then those held, the latest first. Said by day and time on
 * the account's clock, a weekday within a week of today and a date beyond.
 */
export function useMeetingsWith(personId: PersonId): OwnThings {
  const timeZone = useTimeZone()
  const now = useNow()
  const today = ymd(now, timeZone)
  const all = useQuery(meetingsWithQuery(personId))
  const over = (m: MeetingOccurrence) => new Date(m.endsAt).getTime() <= now.getTime()
  const projects = useEveryProject()
  const projectOf = (id: string | null) => {
    const p = id ? projects.data?.find((x) => x.id === id) : undefined
    return p ? <ProjectSquare project={p} /> : null
  }
  const said = (m: MeetingOccurrence) => {
    const at = new Date(m.startsAt)
    const day = ymd(at, timeZone)
    const near = day >= addDays(today, -6) && day <= addDays(today, 6)
    // Within a week its weekday and time; further, the day alone (its year when another year's),
    // so the column keeps one width and the names line up.
    return near ? `${weekdayOf(day, true)} ${clockTime(at, timeZone)}` : shortDay(day, today)
  }
  return {
    things: (all.data ?? []).map((m) => ({
      id: m.meetingId,
      title: m.title,
      to: `/${MEETINGS_ID}/${m.meetingId}?${new URLSearchParams({ at: m.recurrenceId })}`,
      lead: said(m),
      upcoming: !over(m),
      sub: m.location && (
        <span className="inline-flex min-w-0 items-center gap-1">
          <PlacesIcon size={12} aria-hidden="true" className="shrink-0" />
          <OneLine>{m.location}</OneLine>
        </span>
      ),
      trail: (
        <span className="flex shrink-0 items-center gap-2.5 text-meta text-muted">
          {/* As wide as the longest it says ("1h 30m"), so a short one starts where the others do. */}
          <span className="inline-flex w-15 items-center gap-1 tabular-nums">
            <DurationIcon size={12} aria-hidden="true" />
            {lasting(m.durationMinutes)}
          </span>
          {/* The project's cell is there with or without a project, so how long stays in its column. */}
          <span data-meeting-project className="inline-flex size-5 shrink-0">
            {projectOf(m.projectId)}
          </span>
        </span>
      ),
    })),
    isPending: all.isPending,
    isError: all.isError,
    retry: () => void all.refetch(),
  }
}

/** How long a meeting lasts, as a row says it: "45m", "1h", "1h 30m". */
function lasting(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`
}
