import { describe, expect, it } from 'vitest'
import { timeThere } from './words'

describe('the time where a member is', () => {
  const now = new Date('2027-01-12T14:20:10Z')
  it.each([
    ['America/Toronto', '09:20 in Toronto'],
    // A zone that came after this browser.
    ['Mars/Olympus_Mons', 'Olympus Mons'],
  ])('%s', (zone, words) => expect(timeThere(now, zone)).toBe(words))
})
