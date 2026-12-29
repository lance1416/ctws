import { expect, it } from 'vitest'
import { howOften, lasted } from './lengths'

it('says how long', () => {
  expect([45, 60, 90].map(lasted)).toEqual(['45m', '1h', '1h 30m'])
})

it('says how often', () => {
  expect(howOften('FREQ=WEEKLY;BYDAY=TU')).toBe('every week')
  expect(howOften('FREQ=WEEKLY;INTERVAL=2;BYDAY=TU')).toBe('every 2 weeks')
  expect(howOften('FREQ=MONTHLY')).toBe('every month')
})
