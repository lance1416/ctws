import {
  idFrom,
  meetingId,
  type MeetingOccurrence,
  type PersonId,
  personId,
  type UserId,
  userId,
  type Who,
  workspaceId,
} from '@ctws/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../platform/http/api'
import { space } from '../../../platform/http/space'
import * as api from '../api'
import { meetingValues } from '../hooks/useMeetingForm'
import {
  changeAtOnce,
  changeInTurn,
  changeMeeting,
  type FieldsChange,
  lostBodyOf,
  membersChange,
  peopleChange,
  takeBackInTurn,
} from './changeMeeting'

vi.mock(import('../api'), async (original) => ({
  ...(await original()),
  continueSeries: vi.fn(),
  patchOccurrence: vi.fn(),
  patchSeries: vi.fn(),
  readMoved: vi.fn(),
  readOccurrence: vi.fn(),
  readSeries: vi.fn(),
  rejoinSeries: vi.fn(),
  takeBackSeries: vi.fn(),
}))
const {
  continueSeries,
  patchOccurrence,
  patchSeries,
  readMoved,
  readOccurrence,
  rejoinSeries,
  takeBackSeries,
} = vi.mocked(api)

const SERIES = idFrom(meetingId, '11111111-1111-4111-8111-111111111111')
const LATER = idFrom(meetingId, '22222222-2222-4222-8222-222222222222')
const TEAM = idFrom(workspaceId, '44444444-4444-4444-8444-444444444444')
const CHANGE = '33333333-3333-4333-8333-333333333333'
/** The third week of a series that began on October 6. */
const third: MeetingOccurrence = {
  meetingId: SERIES,
  recurrenceId: '2026-10-20T09:30',
  title: 'Standup',
  startsLocal: '2026-10-20T09:30',
  timeZone: 'Europe/London',
  durationMinutes: 30,
  startsAt: '2026-10-20T08:30:00.000Z',
  endsAt: '2026-10-20T09:00:00.000Z',
  rrule: 'FREQ=WEEKLY;BYDAY=TU',
  overridden: false,
  location: null,
  joinUrl: null,
  note: null,
  projectId: null,
  projectName: null,
  attendees: [],
  members: null,
  madeBy: null,
  changedBy: null,
  createdAt: '2026-10-01T09:00:00.000Z',
  updatedAt: '2026-10-01T09:00:00.000Z',
  deletedAttendees: [],
}
const series = { startsLocal: '2026-10-06T09:30', rrule: third.rrule, durationMinutes: 45 }

describe('a changed meeting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.readSeries).mockResolvedValue(series as never)
    patchSeries.mockResolvedValue({ startsLocal: '2026-10-06T11:00', change: CHANGE } as never)
    readMoved.mockResolvedValue({ ...third, startsLocal: '2026-10-20T11:00' })
    readOccurrence.mockResolvedValue(third)
    patchOccurrence.mockResolvedValue(third)
    rejoinSeries.mockResolvedValue(third)
    takeBackSeries.mockResolvedValue(series as never)
  })

  it('writes nothing when nothing differs', async () => {
    const done = await changeMeeting(third, { title: 'Standup' }, 'all')
    expect(await done.takeBack()).toBe(third)
    expect(patchSeries).not.toHaveBeenCalled()
  })

  it('of one date is its time and length alone, put back as they were', async () => {
    const done = await changeMeeting(third, { startsLocal: '2026-10-20T11:00' }, 'one')
    expect(patchOccurrence).toHaveBeenLastCalledWith(SERIES, third.recurrenceId, {
      startsLocal: '2026-10-20T11:00',
    })
    await done.takeBack()
    expect(patchOccurrence).toHaveBeenLastCalledWith(SERIES, third.recurrenceId, {
      startsLocal: third.startsLocal,
    })
  })

  it('of the whole series, moved, is taken back whole', async () => {
    const done = await changeMeeting(
      third,
      { startsLocal: '2026-10-20T11:00', durationMinutes: 60 },
      'all',
    )
    // The start sent is of this date, and says so.
    expect(patchSeries).toHaveBeenLastCalledWith(
      SERIES,
      { startsLocal: '2026-10-20T11:00', durationMinutes: 60, at: third.recurrenceId },
      {},
    )
    expect(done.now?.startsLocal).toBe('2026-10-20T11:00')
    await done.takeBack()
    expect(takeBackSeries).toHaveBeenCalledWith(SERIES, CHANGE)
    expect(patchSeries).toHaveBeenCalledTimes(1)
  })

  it('goes back to the series’ own start and length where nothing is kept to undo', async () => {
    const moved = { startsLocal: '2026-10-20T11:00', durationMinutes: 60 }
    patchSeries.mockResolvedValueOnce({ startsLocal: '2026-10-06T11:00', change: null } as never)
    await (await changeMeeting(third, moved, 'all')).takeBack()
    expect(takeBackSeries).not.toHaveBeenCalled()
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, series)
  })

  it('writes nothing over a change since, or once it is taken back', async () => {
    const [gone, changed] = [404, 409].map((status) => new ApiError(status, 'No'))
    const done = await changeMeeting(third, { startsLocal: '2026-10-20T11:00' }, 'all')
    takeBackSeries.mockRejectedValueOnce(changed)
    await expect(done.takeBack()).rejects.toBe(changed)
    takeBackSeries.mockRejectedValueOnce(gone)
    expect(await done.takeBack()).toBe(third)
    expect(patchSeries).toHaveBeenCalledTimes(1)
  })

  it('of the whole series, saved but not read again, is still saved', async () => {
    patchSeries.mockResolvedValueOnce({ change: null } as never)
    readOccurrence.mockRejectedValueOnce(new Error('offline'))
    const done = await changeMeeting(third, { title: 'Sync' }, 'all')
    expect(done.now).toBeNull()
    await done.takeBack()
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, { title: 'Standup' })
  })

  it('from this one on joins the series again when taken back', async () => {
    continueSeries.mockResolvedValue({ ...third, meetingId: LATER, change: null })
    const done = await changeMeeting(third, { title: 'Sync' }, 'following')
    expect(continueSeries).toHaveBeenCalledWith(SERIES, third.recurrenceId, { title: 'Sync' })
    await done.takeBack()
    expect(rejoinSeries).toHaveBeenCalledWith(LATER)
    expect(patchSeries).not.toHaveBeenCalled()
  })

  it('from its first one on is the same series, put back whole', async () => {
    continueSeries.mockResolvedValue({ ...third, change: null })
    const done = await changeMeeting(third, { title: 'Sync' }, 'following')
    await done.takeBack()
    expect(rejoinSeries).not.toHaveBeenCalled()
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, { title: 'Standup' })
  })
})

describe('what a change is asked to lose', () => {
  const later = { startsLocal: '2026-10-20T11:00' }

  it('is nothing for one date, or where no date moves', () => {
    expect(lostBodyOf(third, later, 'one')).toBeNull()
    expect(lostBodyOf(third, { title: 'Sync' }, 'all')).toBeNull()
  })

  it('is what will be written, from the date on or by it', () => {
    expect(lostBodyOf(third, later, 'all')).toEqual({ ...later, at: third.recurrenceId })
    expect(lostBodyOf(third, later, 'following')).toEqual({ ...later, from: third.recurrenceId })
    expect(lostBodyOf(third, { timeZone: 'Asia/Tokyo' }, 'all')).toEqual({ timeZone: 'Asia/Tokyo' })
  })
})

describe('two changes of one meeting', () => {
  const dentist: MeetingOccurrence = { ...third, title: 'Dentist', rrule: null }
  const toThe22nd: FieldsChange = (now) => ({
    startsLocal: `2026-10-22${now.startsLocal.slice(10)}`,
  })
  const atTwo: FieldsChange = (now) => ({ startsLocal: `${now.startsLocal.slice(0, 10)}T14:00` })
  /** The server's meeting, moved by each patch, its first answer held until it is let go. */
  const server = (first: 'saved' | 'refused') => {
    let go = () => {}
    const held = new Promise<void>((done) => (go = done))
    let now = dentist
    let n = 0
    patchSeries.mockImplementation(async (_, patch) => {
      if (n++ === 0) {
        await held
        if (first === 'refused') throw new Error('refused')
      }
      const startsLocal = patch.startsLocal ?? now.startsLocal
      now = { ...now, ...(patch as object), startsLocal, recurrenceId: startsLocal }
      return { startsLocal, change: CHANGE } as never
    })
    readMoved.mockImplementation(async () => now)
    return { go, now: () => now }
  }
  beforeEach(() => vi.clearAllMocks())

  it('are both kept, the second made of what the first left', async () => {
    const { go, now } = server('saved')
    const day = changeInTurn(dentist, 'day', toThe22nd, 'all')
    const time = changeInTurn(dentist, 'time', atTwo, 'all')
    await vi.waitFor(() => expect(patchSeries).toHaveBeenCalledOnce())
    go()
    await day
    expect((await time).from.startsLocal).toBe('2026-10-22T09:30')
    expect(now().startsLocal).toBe('2026-10-22T14:00')
  })

  it('leave the day as it was when the first was refused', async () => {
    const { go, now } = server('refused')
    const day = changeInTurn(dentist, 'day', toThe22nd, 'all')
    const time = changeInTurn(dentist, 'time', atTwo, 'all')
    go()
    await expect(day).rejects.toThrow('refused')
    await time
    expect(now().startsLocal).toBe('2026-10-20T14:00')
  })

  it('are not sent over a meeting that could not be read after the first', async () => {
    const { go } = server('saved')
    readMoved.mockRejectedValue(new Error('gone'))
    const day = changeInTurn(dentist, 'day', toThe22nd, 'all')
    const time = changeInTurn(dentist, 'time', atTwo, 'all')
    go()
    expect((await day).now).toBeNull()
    await expect(time).rejects.toThrow()
    expect(patchSeries).toHaveBeenCalledOnce()
  })

  const toThe20th: FieldsChange = (now) => ({
    startsLocal: `2026-10-20${now.startsLocal.slice(10)}`,
  })

  it('stay apart as one is taken back while the other is on its way', async () => {
    const { go, now } = server('saved')
    go()
    const day = await changeInTurn(dentist, 'day', toThe22nd, 'all')
    const time = changeInTurn(day.now!, 'time', atTwo, 'all')
    const undone = await takeBackInTurn(day, 'day', toThe20th)
    await time
    expect(now().startsLocal).toBe('2026-10-20T14:00')
    expect(undone.now!.startsLocal).toBe('2026-10-20T14:00')
  })

  it('are taken back whole when nothing was changed since', async () => {
    const { go } = server('saved')
    go()
    const day = await changeInTurn(dentist, 'day', toThe22nd, 'all')
    await takeBackInTurn(day, 'day', toThe20th)
    expect(takeBackSeries).toHaveBeenCalledWith(SERIES, CHANGE)
    expect(patchSeries).toHaveBeenCalledOnce()
  })

  it('go together when the page does', async () => {
    const { go } = server('saved')
    const day = changeInTurn(dentist, 'day', toThe22nd, 'all')
    await vi.waitFor(() => expect(patchSeries).toHaveBeenCalledOnce())
    await changeAtOnce(dentist, 'time', atTwo, 'all')
    expect(patchSeries).toHaveBeenLastCalledWith(
      SERIES,
      expect.objectContaining({ startsLocal: '2026-10-22T14:00' }),
      { keepalive: true },
    )
    go()
    await day
  })
})

describe('in a team, a change taken back', () => {
  const [ada, bo] = [1, 2].map((n) => ({
    id: idFrom(userId, `${n}0000000-0000-4000-8000-000000000000`),
    name: 'Somebody',
    avatarId: null,
  })) as [Who, Who]
  const ours: MeetingOccurrence = {
    ...third,
    rrule: null,
    members: { wholeTeam: false, people: [ada, bo] },
  }
  beforeEach(() => {
    vi.clearAllMocks()
    space.team = TEAM
    patchOccurrence.mockResolvedValue(third)
    readOccurrence.mockResolvedValue(ours)
    patchSeries.mockResolvedValue({ ...series, change: null } as never)
  })
  afterEach(() => {
    space.team = null
  })

  it('says what the change left, of one date and of the series', async () => {
    const [moved, back] = [{ startsLocal: '2026-10-20T11:00' }, { startsLocal: third.startsLocal }]
    await (await changeMeeting(third, moved, 'one')).takeBack()
    expect(patchOccurrence).toHaveBeenLastCalledWith(SERIES, third.recurrenceId, {
      ...back,
      ifStill: moved,
    })
    const done = await changeMeeting(ours, { title: 'Sync' }, 'all')
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, { title: 'Sync' }, {})
    await done.takeBack()
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, {
      title: 'Standup',
      ifStill: { title: 'Sync' },
    })
  })

  it('says the start and rule that the series has, where nothing is kept to undo', async () => {
    const after = { startsLocal: '2026-10-06T11:00', rrule: third.rrule, durationMinutes: 60 }
    patchSeries.mockResolvedValueOnce({ ...after, change: null } as never)
    vi.mocked(api.readSeries).mockResolvedValue(series as never)
    readMoved.mockResolvedValue(third)
    const moved = { startsLocal: '2026-10-20T11:00', durationMinutes: 60 }
    await (await changeMeeting(third, moved, 'all')).takeBack()
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, { ...series, ifStill: after })
  })

  it('after another of the same person, says what that left', async () => {
    patchSeries.mockResolvedValue({ ...series, change: null } as never)
    readOccurrence.mockResolvedValueOnce({ ...ours, title: 'Sync' })
    const title = await changeInTurn(ours, 'title', () => ({ title: 'Sync' }), 'all')
    readOccurrence.mockResolvedValueOnce({ ...ours, title: 'Sync', location: 'Room 1' })
    const place = changeInTurn(title.now!, 'where', () => ({ location: 'Room 1' }), 'all')
    await Promise.all([place, takeBackInTurn(title, 'title', () => ({ title: 'Standup' }))])
    expect(patchSeries).toHaveBeenLastCalledWith(
      SERIES,
      { title: 'Standup', ifStill: { title: 'Sync' } },
      {},
    )
  })
})

describe('a change of who of the team comes', () => {
  const [ada, bo, cy] = [1, 2, 3].map((n) =>
    idFrom(userId, `${n}0000000-0000-4000-8000-000000000000`),
  ) as [UserId, UserId, UserId]
  const after = (now: 'team' | UserId[], change: FieldsChange) =>
    change({ ...meetingValues(third), members: now }).members

  it('leaves those another change added, and the whole team is all of it', () => {
    expect(after([ada, cy], membersChange([ada, bo], [ada]))).toEqual([ada, cy, bo])
    expect(after([ada, bo, cy], membersChange([ada], [ada, bo]))).toEqual([ada, cy])
    expect(after([ada], membersChange('team', [ada]))).toBe('team')
    expect(after('team', membersChange([ada], 'team'))).toEqual([ada])
    // Nobody at all is no answer: it is as the change says.
    expect(after([bo], membersChange([ada], [ada, bo]))).toEqual([ada])
  })
})

describe('a change of who comes', () => {
  const [ana, ben, cy] = [1, 2, 3].map((n) =>
    idFrom(personId, `${n}0000000-0000-4000-8000-000000000000`),
  ) as [PersonId, PersonId, PersonId]
  const after = (now: PersonId[], change: FieldsChange) =>
    change({ ...meetingValues(third), attendeeIds: now }).attendeeIds

  it('leaves those another change added or removed', () => {
    expect(after([ana, cy], peopleChange([ana, ben], [ana]))).toEqual([ana, cy, ben])
    // Taken back.
    expect(after([ana, ben, cy], peopleChange([ana], [ana, ben]))).toEqual([ana, cy])
    expect(after([], peopleChange([ana, ben], [ana]))).toEqual([ben])
  })
})
