import { describe, expect, it } from 'vitest'
import { dueTodayAt } from './leads'

const TODAY = '2026-10-12' // a Monday
const TZ = 'America/Toronto' // EDT, UTC-4, all of this month

describe('dueTodayAt', () => {
  it('gives the clock of a deadline today, and nothing by the end of today or on other days', () => {
    expect(dueTodayAt('2026-10-12T20:00:00.000Z', TODAY, TZ)).toBe('16:00')
    expect(dueTodayAt('2026-10-13T03:59:00.000Z', TODAY, TZ)).toBeNull()
    expect(dueTodayAt('2026-10-13T20:00:00.000Z', TODAY, TZ)).toBeNull()
    expect(dueTodayAt(null, TODAY, TZ)).toBeNull()
  })
})
