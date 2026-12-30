import type { LostBody, MeetingOccurrence, UpdateSeriesBody } from '@ctws/contracts'
import type { CallOptions } from '../../../platform/http/api'
import {
  continueSeries,
  type EditScope,
  patchOccurrence,
  patchSeries,
  readMoved,
  readOccurrence,
  readSeries,
  rejoinSeries,
} from '../api'
import { type MeetingForm, meetingValues, seriesPatch } from '../hooks/useMeetingForm'

/** A change that was saved: the meeting as it is now, and what puts it back as it was. */
type Changed = {
  now: MeetingOccurrence | null
  takeBack: () => Promise<MeetingOccurrence | null>
}

/** What the fields of a patch were before it. */
function before(m: MeetingOccurrence, patch: UpdateSeriesBody): UpdateSeriesBody {
  const was = { ...m, attendeeIds: m.attendees.map((a) => a.id) }
  return Object.fromEntries(
    Object.keys(patch).map((key) => [key, was[key as keyof typeof was]]),
  ) as UpdateSeriesBody
}

/** Whether a change moves the dates of a series, and so may lose those changed on their own. */
const movesDates = (patch: UpdateSeriesBody) =>
  patch.startsLocal !== undefined || patch.rrule !== undefined || patch.timeZone !== undefined

/** The change as the server is asked what it would lose; null where it can lose nothing. */
export function lostBodyOf(
  m: MeetingOccurrence,
  change: Partial<MeetingForm>,
  scope: EditScope,
): LostBody | null {
  const patch = seriesPatch({ ...meetingValues(m), ...change }, m)
  if (scope === 'one' || !movesDates(patch)) return null
  if (scope === 'following') return { ...patch, from: m.recurrenceId }
  return patch.startsLocal !== undefined || patch.rrule !== undefined
    ? { ...patch, at: m.recurrenceId }
    : patch
}

/**
 * Changes a meeting as far as `scope` reaches. `one` writes only when it is and how long: nothing
 * else of it can differ from its series. `following` makes a series that takes over from this one
 * on, unless this is the first. A meeting that does not repeat is changed whole.
 */
export async function changeMeeting(
  m: MeetingOccurrence,
  change: Partial<MeetingForm>,
  scope: EditScope,
  options: CallOptions = {},
): Promise<Changed> {
  const { meetingId: id, recurrenceId } = m
  const patch = seriesPatch({ ...meetingValues(m), ...change }, m)
  if (Object.keys(patch).length === 0) return { now: m, takeBack: () => Promise.resolve(m) }

  if (scope === 'one') {
    const { startsLocal, durationMinutes } = patch
    const own = {
      ...(startsLocal !== undefined ? { startsLocal } : {}),
      ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    }
    return {
      now: await patchOccurrence(id, recurrenceId, own),
      takeBack: () => patchOccurrence(id, recurrenceId, before(m, own)),
    }
  }

  const isDated = patch.startsLocal !== undefined || patch.rrule !== undefined
  // The series' own start and rule, which this occurrence does not tell.
  const series = m.rrule && isDated ? await readSeries(id) : null
  const putBack = async () => {
    await patchSeries(id, {
      ...before(m, patch),
      ...(series ? { startsLocal: series.startsLocal, rrule: series.rrule } : {}),
      ...(series && patch.durationMinutes !== undefined
        ? { durationMinutes: series.durationMinutes }
        : {}),
    })
    return readOccurrence(id, recurrenceId)
  }

  if (scope === 'following') {
    const now = await continueSeries(id, recurrenceId, patch)
    return { now, takeBack: () => (now.meetingId === id ? putBack() : rejoinSeries(now.meetingId)) }
  }
  // `at` says whose new time this is: every meeting moves as that one does.
  const saved = await patchSeries(id, isDated ? { ...patch, at: recurrenceId } : patch, options)
  // The page is going: there is nothing left to show it on.
  if (options.keepalive) return { now: null, takeBack: putBack }
  // It is saved, whether or not it can be read again.
  const now = await (
    isDated
      ? readMoved(id, patch.startsLocal ?? m.startsLocal, saved.startsLocal)
      : readOccurrence(id, recurrenceId)
  ).catch(() => null)
  return { now, takeBack: putBack }
}
