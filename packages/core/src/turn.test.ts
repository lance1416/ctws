import { expect, it } from 'vitest'
import { turnDay } from './turn'

it.each([
  ['them', 'email', '2026-06-15'],
  ['them', 'call', '2026-06-15'],
  ['me', 'email', '2026-06-12'],
  ['me', 'message', '2026-06-12'],
  ['me', 'call', '2026-06-17'],
  ['me', 'in_person', '2026-06-17'],
] as const)('the day of %s after a %s, on the account’s calendar', (turn, channel, day) => {
  expect(turnDay(turn, channel, new Date('2026-06-09T22:00:00Z'), 'Asia/Shanghai')).toBe(day)
})
