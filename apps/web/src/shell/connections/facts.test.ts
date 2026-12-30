import type { Connection } from '@ctws/contracts'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { dueOf, endChips, meetingDay } from './facts'

const CLOCK = { today: '2026-10-22', timeZone: 'UTC' }

describe('the facts of a connection', () => {
  it('says of a message whose turn it is as its thread does', () => {
    const said = (awaiting: object | null, yourTurn: boolean) =>
      renderToStaticMarkup(
        endChips(
          { type: 'communication', channel: 'call', awaiting, yourTurn } as unknown as Connection,
          CLOCK,
        ),
      ).replace(/<[^>]*>/g, '')
    expect(said({ turn: 'me', followUpOn: '2026-10-26' }, true)).toBe('Call back Mon')
    expect(said({ turn: 'me', followUpOn: null }, true)).toBe('Your turn')
    expect(said({ turn: 'them', followUpOn: '2026-10-26' }, false)).toBe('Awaiting reply')
    expect(said(null, true)).toBe('Your turn')
    expect(said(null, false)).toBe('')
  })

  it('says the time of a meeting to come, the day of one that was', () => {
    expect(meetingDay('2026-10-22T16:30:00Z', true, CLOCK)).toBe('Today 16:30')
    expect(meetingDay('2026-10-30T10:00:00Z', true, CLOCK)).toBe('Fri, Oct 30 10:00')
    expect(meetingDay('2027-01-01T10:00:00Z', true, CLOCK)).toBe('Fri, Jan 1 10:00')
    expect(meetingDay('2027-10-22T10:00:00Z', true, CLOCK)).toBe('Fri, Oct 22, 2027 10:00')
    expect(meetingDay('2026-10-10T10:00:00Z', false, CLOCK)).toBe('Oct 10')
    expect(meetingDay('2025-10-10T10:00:00Z', false, CLOCK)).toBe('Oct 10, 2025')
  })

  it('says a deadline as loudly as it is near', () => {
    const due = (day: string, status: 'todo' | 'done' = 'todo') =>
      dueOf({ dueAt: `${day}T18:00:00Z`, status }, CLOCK.today, 'UTC')
    expect(due('2026-10-20')).toMatchObject({
      text: 'Oct 20',
      tone: expect.stringContaining('stop'),
    })
    expect(due('2026-10-20', 'done')).toMatchObject({ tone: expect.stringContaining('muted') })
    expect(due('2026-10-23')).toMatchObject({
      text: 'Tomorrow',
      tone: expect.stringContaining('warn'),
    })
    expect(due('2026-10-25')).toMatchObject({ text: 'Sun', tone: expect.stringContaining('muted') })
    expect(due('2026-12-01')).toMatchObject({
      text: 'Dec 1',
      tone: expect.stringContaining('muted'),
    })
  })
})
