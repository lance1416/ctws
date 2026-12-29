import { describe, expect, it } from 'vitest'
import { meetingWhen } from './meetingWhen'

const NOW = new Date('2026-10-20T09:00:00.000Z')

describe('meetingWhen', () => {
  it('says the weekday and time in the week to come, and today by name, on the reader’s clock', () => {
    // 14:00 in London on Thursday Oct 22.
    expect(meetingWhen('2026-10-22T13:00:00.000Z', 'Europe/London', NOW)).toBe('Thu 14:00')
    // 20:00 on Oct 25 in Toronto is already Oct 26 in UTC.
    expect(meetingWhen('2026-10-26T00:00:00.000Z', 'America/Toronto', NOW)).toBe('Sun 20:00')
    expect(meetingWhen('2026-10-20T16:00:00.000Z', 'Europe/London', NOW)).toBe('Today 17:00')
    // Over an hour ago, and still today.
    expect(meetingWhen('2026-10-20T07:00:00.000Z', 'Europe/London', NOW)).toBe('Today 08:00')
  })

  it('says the day when it is past or further off', () => {
    // The Thursday before: "Thu 14:00" would read as the one to come.
    expect(meetingWhen('2026-10-15T13:00:00.000Z', 'Europe/London', NOW)).toBe('Oct 15')
    expect(meetingWhen('2026-10-19T13:00:00.000Z', 'Europe/London', NOW)).toBe('Oct 19')
    expect(meetingWhen('2026-10-27T13:00:00.000Z', 'Europe/London', NOW)).toBe('Oct 27')
    expect(meetingWhen('2026-09-30T13:00:00.000Z', 'Europe/London', NOW)).toBe('Sep 30')
    expect(meetingWhen('2026-11-30T13:00:00.000Z', 'Europe/London', NOW)).toBe('Nov 30')
    expect(meetingWhen('2027-01-30T13:00:00.000Z', 'Europe/London', NOW)).toBe('Jan 30, 2027')
  })
})
