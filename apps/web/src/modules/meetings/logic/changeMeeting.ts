import type {
  LostBody,
  MeetingOccurrence,
  MeetingSeries,
  PersonId,
  UpdateSeriesBody,
} from '@ctws/contracts'
import { withDifference } from '../../../platform/forms/listChange'
import { ApiError, type CallOptions } from '../../../platform/http/api'
import { ifStill } from '../../../platform/http/ifStill'
import { asReplaced } from '../../../platform/http/replaced'
import { inTurn } from '../../../platform/http/inTurn'
import {
  continueSeries,
  type EditScope,
  patchOccurrence,
  patchSeries,
  readMoved,
  readOccurrence,
  readSeries,
  occurrenceKeyOf,
  rejoinSeries,
  seriesKey,
  takeBackSeries,
} from '../api'
import {
  type MeetingForm,
  type MeetingMembers,
  meetingValues,
  seriesPatch,
} from '../hooks/useMeetingForm'

/** A change that was saved: the meeting as it is now, and what puts it back as it was. */
type Changed = {
  now: MeetingOccurrence | null
  takeBack: () => Promise<MeetingOccurrence | null>
}

/** What the fields of a patch were before it. */
function before(m: MeetingOccurrence, patch: UpdateSeriesBody): UpdateSeriesBody {
  const was = {
    ...m,
    attendeeIds: m.attendees.map((a) => a.id),
    members: m.members?.wholeTeam ? 'team' : m.members?.people.map((one) => one.id),
  }
  return Object.fromEntries(
    Object.keys(patch).map((key) => [key, was[key as keyof typeof was]]),
  ) as UpdateSeriesBody
}

type Dated = Pick<MeetingSeries, 'startsLocal' | 'rrule' | 'durationMinutes'>

/** What a patch of a series left it as: its start and rule are the ones of the series it answered. */
function leftBy(
  { attendeeIds: _people, at: _at, ifStill: _was, startsLocal, rrule, ...rest }: UpdateSeriesBody,
  isDated: boolean,
  saved: Partial<Dated>,
): NonNullable<UpdateSeriesBody['ifStill']> {
  if (!isDated) return rest
  return {
    ...rest,
    ...(saved.startsLocal !== undefined && { startsLocal: saved.startsLocal }),
    ...(saved.rrule !== undefined && { rrule: saved.rrule }),
  }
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
  /** It takes back a change before others of the same person, as `m` has them. */
  isUndo = false,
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
      now: await patchOccurrence(id, recurrenceId, {
        ...own,
        ...(isUndo && ifStill(before(m, own))),
      }),
      takeBack: () =>
        patchOccurrence(
          id,
          recurrenceId,
          asReplaced(occurrenceKeyOf(id, recurrenceId), { ...before(m, own), ...ifStill(own) }),
        ),
    }
  }

  const isDated = patch.startsLocal !== undefined || patch.rrule !== undefined
  // The series' own start and rule, which this occurrence does not tell.
  const series = m.rrule && isDated ? await readSeries(id) : null
  const putBack = async (made: string | null, saved: Partial<Dated> = {}) => {
    if (made) {
      // Kept whole, with the dates of their own that it lost.
      await takeBackSeries(id, made).catch((e: unknown) => {
        // Taken back already.
        if (!(e instanceof ApiError && e.status === 404)) throw e
      })
      return readOccurrence(id, recurrenceId)
    }
    const back = {
      ...before(m, patch),
      ...(series ? { startsLocal: series.startsLocal, rrule: series.rrule } : {}),
      ...(series && patch.durationMinutes !== undefined
        ? { durationMinutes: series.durationMinutes }
        : {}),
      ...ifStill(leftBy(patch, isDated, saved)),
    }
    await patchSeries(id, asReplaced(seriesKey(id), back))
    return readOccurrence(id, recurrenceId)
  }

  if (scope === 'following') {
    const now = await continueSeries(id, recurrenceId, patch)
    return {
      now,
      takeBack: () => (now.meetingId === id ? putBack(now.change) : rejoinSeries(now.meetingId)),
    }
  }
  // `at` says whose new time this is: every meeting moves as that one does.
  const saved = await patchSeries(
    id,
    {
      ...patch,
      ...(isDated && { at: recurrenceId }),
      ...(isUndo && ifStill(before(m, patch))),
    },
    options,
  )
  const takeBack = () => putBack(saved.change, saved)
  // The page is going: there is nothing left to show it on.
  if (options.keepalive) return { now: null, takeBack }
  // It is saved, whether or not it can be read again.
  const now = await (
    isDated
      ? readMoved(id, patch.startsLocal ?? m.startsLocal, saved.startsLocal)
      : readOccurrence(id, recurrenceId)
  ).catch(() => null)
  return { now, takeBack }
}

/** A change of some of a meeting's fields, worked out from the fields as they are then. */
export type FieldsChange = (now: MeetingForm) => Partial<MeetingForm>

const nameOf = (m: MeetingOccurrence) => `${m.meetingId}:${m.recurrenceId}`
/** The changes asked for and not answered yet, by the meeting they are of and the value. */
const waiting = new Map<string, Map<string, FieldsChange>>()
/**
 * What the changes before one that waits made of its meeting, by the name it had; null when that
 * could not be read again.
 */
const became = new Map<string, MeetingOccurrence | null>()

/** Those who come and those who go between two lists of who is there: anyone else stays as they are. */
export const peopleChange =
  (next: readonly PersonId[], was: readonly PersonId[]): FieldsChange =>
  ({ attendeeIds: now }) => ({
    attendeeIds: withDifference(now, was, next),
  })

/** The same of a team's members; between some and all of it there is no difference to keep. */
export const membersChange =
  (next: MeetingMembers, was: MeetingMembers): FieldsChange =>
  ({ members: now }) => {
    if (next === 'team' || was === 'team' || !now || now === 'team') return { members: next }
    const left = withDifference(now, was, next)
    return { members: left.length > 0 ? left : next }
  }

/** Runs once the changes before are answered, on what they made of the meeting. */
async function inMeetingsTurn<T extends { now: MeetingOccurrence | null }>(
  m: MeetingOccurrence,
  id: string,
  change: FieldsChange,
  run: (from: MeetingOccurrence) => Promise<T>,
): Promise<T & { from: MeetingOccurrence }> {
  const name = nameOf(m)
  const others = waiting.get(name) ?? new Map<string, FieldsChange>()
  waiting.set(name, others.set(id, change))
  try {
    return await inTurn('meetings', async () => {
      const from = became.has(name) ? became.get(name) : m
      if (!from) throw new Error('What the change before it made of the meeting is not known.')
      const done = await run(from)
      became.set(name, done.now)
      became.set(nameOf(from), done.now)
      return { ...done, from }
    })
  } finally {
    others.delete(id)
    if (others.size === 0) waiting.delete(name)
    if (waiting.size === 0) became.clear()
  }
}

type InTurn = Changed & { from: MeetingOccurrence; scope: EditScope }

/**
 * Changes a meeting after the changes before it: a day and a time are one field to the server, and
 * each would else be sent with the other as it was.
 */
export const changeInTurn = (
  m: MeetingOccurrence,
  id: string,
  change: FieldsChange,
  scope: EditScope,
): Promise<InTurn> =>
  inMeetingsTurn(m, id, change, async (from) => ({
    ...(await changeMeeting(from, change(meetingValues(from)), scope)),
    scope,
  }))

/**
 * Takes a change back, after those made since: with none, all of it goes back as it was; with some,
 * only what `back` says of it does, and they stay.
 */
export function takeBackInTurn(done: InTurn, id: string, back: FieldsChange) {
  const m = done.now ?? done.from
  // One from a date on made a series of its own, which is all there is of it.
  const scope = done.scope === 'following' ? 'all' : done.scope
  return inMeetingsTurn(m, `undo ${id}`, back, async (from) => ({
    now:
      from === m
        ? await done.takeBack()
        : (await changeMeeting(from, back(meetingValues(from)), scope, {}, true)).now,
  }))
}

/**
 * The page is going, and nothing can wait for an answer: the change is sent with those of the same
 * meeting that are not answered.
 */
export function changeAtOnce(
  m: MeetingOccurrence,
  id: string,
  change: FieldsChange,
  scope: EditScope,
): Promise<Changed> {
  const all = new Map(waiting.get(nameOf(m))).set(id, change)
  const fields = [...all.values()].reduce<MeetingForm>(
    (now, each) => ({ ...now, ...each(now) }),
    meetingValues(m),
  )
  return changeMeeting(m, fields, scope, { keepalive: true })
}
