import { clockTime } from '@ctws/core/clock'
import { useQuery } from '@tanstack/react-query'
import { useNow } from '../../../platform/time/useNow'
import { KIND_ICON } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { useTimeZone } from '../../../shell/auth'
import { DayThing, DayThings } from '../../../shell/review'
import { meetingCalendarQuery } from '../api'
import { occurrencePath } from '../logic/id'

/** A day's meetings that have begun, each opening that occurrence. */
export function MeetingsHeld({ day }: { day: string }) {
  const zone = useTimeZone()
  const now = useNow()
  const entries = useQuery(meetingCalendarQuery({ from: day, to: day }))
  return (
    <DayThings what="meetings" query={entries}>
      {entries.data?.flatMap((m) =>
        m.startsAt === null || Date.parse(m.startsAt) > now.getTime() ? (
          []
        ) : (
          <DayThing
            key={`${m.id}:${m.recurrenceId}`}
            to={occurrencePath(m.id, m.recurrenceId)}
            lead={<KIND_ICON.meeting size={14} aria-hidden="true" className={KIND_TEXT.meeting} />}
            title={m.title}
            time={clockTime(new Date(m.startsAt), zone)}
          />
        ),
      )}
    </DayThings>
  )
}
