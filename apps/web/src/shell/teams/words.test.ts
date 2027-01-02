import { describe, expect, it } from 'vitest'
import { deleteQuestion, timeThere, untilWords } from './words'

describe('the time where a member is', () => {
  const now = new Date('2027-01-12T14:20:10Z')
  it.each([
    ['America/Toronto', '09:20 in Toronto'],
    // A zone that came after this browser.
    ['Mars/Olympus_Mons', 'Olympus Mons'],
  ])('%s', (zone, words) => expect(timeThere(now, zone)).toBe(words))
})

describe('until when a link works', () => {
  it.each([
    ['2027-01-12T23:59:00Z', 'Europe/London', 'today at 23:59'],
    ['2027-01-13T14:20:10Z', 'Europe/London', 'tomorrow at 14:20'],
    ['2027-01-19T14:20:10Z', 'Europe/London', 'Jan\u00a019 at 14:20'],
    // A day further on, where the person is.
    ['2027-01-19T14:20:10Z', 'Pacific/Auckland', 'Jan\u00a020 at 03:20'],
  ])('%s in %s', (at, zone, words) => expect(untilWords(at, zone, '2027-01-12')).toBe(words))
})

describe('the question before a team is deleted', () => {
  it.each([
    [4, 'go, for all 4 people.'],
    [2, 'go, for both people.'],
    [1, 'go.'],
    // Not known.
    [undefined, 'go, for everyone in it.'],
  ])('%s people', (people, words) =>
    expect(deleteQuestion('Marsh Lane', people)).toBe(
      `Delete Marsh Lane? All its projects, tasks, notes and meetings ${words} You can restore it for 30 days.`,
    ),
  )
})
