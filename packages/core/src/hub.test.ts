import { describe, expect, it } from 'vitest'
import { joinReady, joinToday } from './hub'

const today = (
  id: string,
  segment: 'overdue' | 'today' | 'in_progress',
  dueAt: string | null = null,
  updatedAt = '2026-10-20T09:00:00.000Z',
) => ({ id, segment, dueAt, updatedAt })
const ready = (
  id: string,
  {
    scheduledOn = null,
    dueAt = null,
    newSince = null,
  }: Partial<Record<'scheduledOn' | 'dueAt' | 'newSince', string | null>> = {},
) => ({ id, scheduledOn, dueAt, newSince })
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id).join(' ')

describe('joinToday', () => {
  it('keeps the parts, and puts a deadline before none and the soonest first', () => {
    const rows = [
      today('p-late', 'overdue', '2026-10-20T09:00:00.000Z'),
      today('p-due', 'today', '2026-10-22T17:00:00.000Z'),
      today('p-plan', 'today'),
      today('t-late', 'overdue', '2026-10-19T09:00:00.000Z'),
      today('t-due', 'today', '2026-10-22T12:00:00.000Z'),
      today('t-plan', 'today'),
    ]
    expect(ids(joinToday(rows))).toBe('t-late p-late t-due p-due p-plan t-plan')
  })

  it('has what was touched last first among those in progress, whatever their deadline', () => {
    const rows = [
      today('p-new', 'in_progress', null, '2026-10-22T08:00:00.000Z'),
      today('p-old', 'in_progress', null, '2026-10-20T08:00:00.000Z'),
      today('t', 'in_progress', '2026-10-23T08:00:00.000Z', '2026-10-21T08:00:00.000Z'),
    ]
    expect(ids(joinToday(rows))).toBe('p-new t p-old')
  })

  it('leaves the rows of one workspace and its argument as they were', () => {
    const rows = [today('b', 'today'), today('a', 'today'), today('c', 'today')]
    expect(ids(joinToday(rows))).toBe('b a c')
    expect(joinToday(rows)).not.toBe(rows)
  })
})

describe('joinReady', () => {
  it('has what is new first, the newest at the top, and the rest by plan and deadline', () => {
    const rows = [
      ready('p-plan', { scheduledOn: '2026-10-21' }),
      ready('p-due', { dueAt: '2026-10-25T09:00:00.000Z' }),
      ready('p'),
      ready('t-plan', { scheduledOn: '2026-10-20' }),
      ready('t-new', { newSince: '2026-10-20T09:00:00.000Z' }),
      ready('t'),
      ready('u-due', { dueAt: '2026-10-24T09:00:00.000Z' }),
      ready('u-newer', { newSince: '2026-10-21T09:00:00.000Z' }),
    ]
    expect(ids(joinReady(rows))).toBe('u-newer t-new t-plan p-plan u-due p-due p t')
  })
})
