import { idFrom, meetingId, type MeetingOccurrence } from '@ctws/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import { changeMeeting, lostBodyOf } from './changeMeeting'

vi.mock(import('../api'), async (original) => ({
  ...(await original()),
  continueSeries: vi.fn(),
  patchOccurrence: vi.fn(),
  patchSeries: vi.fn(),
  readMoved: vi.fn(),
  readOccurrence: vi.fn(),
  readSeries: vi.fn(),
  rejoinSeries: vi.fn(),
}))
const { continueSeries, patchOccurrence, patchSeries, readMoved, readOccurrence, rejoinSeries } =
  vi.mocked(api)

const SERIES = idFrom(meetingId, '11111111-1111-4111-8111-111111111111')
const LATER = idFrom(meetingId, '22222222-2222-4222-8222-222222222222')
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
}
const series = { startsLocal: '2026-10-06T09:30', rrule: third.rrule, durationMinutes: 45 }

describe('a changed meeting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.readSeries).mockResolvedValue(series as never)
    patchSeries.mockResolvedValue({ startsLocal: '2026-10-06T11:00' } as never)
    readMoved.mockResolvedValue({ ...third, startsLocal: '2026-10-20T11:00' })
    readOccurrence.mockResolvedValue(third)
    patchOccurrence.mockResolvedValue(third)
    rejoinSeries.mockResolvedValue(third)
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

  it('of the whole series, moved, goes back to the series’ own start and length', async () => {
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
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, series)
  })

  it('of the whole series, saved but not read again, is still saved', async () => {
    readOccurrence.mockRejectedValueOnce(new Error('offline'))
    const done = await changeMeeting(third, { title: 'Sync' }, 'all')
    expect(done.now).toBeNull()
    await done.takeBack()
    expect(patchSeries).toHaveBeenLastCalledWith(SERIES, { title: 'Standup' })
  })

  it('from this one on joins the series again when taken back', async () => {
    continueSeries.mockResolvedValue({ ...third, meetingId: LATER })
    const done = await changeMeeting(third, { title: 'Sync' }, 'following')
    expect(continueSeries).toHaveBeenCalledWith(SERIES, third.recurrenceId, { title: 'Sync' })
    await done.takeBack()
    expect(rejoinSeries).toHaveBeenCalledWith(LATER)
    expect(patchSeries).not.toHaveBeenCalled()
  })

  it('from its first one on is the same series, put back whole', async () => {
    continueSeries.mockResolvedValue(third)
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
