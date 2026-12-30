import { describe, expect, it } from 'vitest'
import { daysInMonth, parseDay, parseMonth, whyNotADay } from './parse'

// A Wednesday.
const TODAY = '2026-10-21'

describe('parseDay', () => {
  it("reads the ways the requirement lists, and today's words", () => {
    expect(parseDay('Oct 29', TODAY, 'coming')).toBe('2026-10-29')
    expect(parseDay('29 Oct', TODAY, 'coming')).toBe('2026-10-29')
    expect(parseDay('29/10', TODAY, 'coming')).toBe('2026-10-29')
    expect(parseDay('2026-10-29', TODAY, 'coming')).toBe('2026-10-29')
    expect(parseDay('tomorrow', TODAY, 'coming')).toBe('2026-10-22')
    expect(parseDay('fri', TODAY, 'coming')).toBe('2026-10-23')
    expect(parseDay('today', TODAY, 'coming')).toBe(TODAY)
    expect(parseDay('next week', TODAY, 'coming')).toBe('2026-10-26')
    expect(parseDay('in 3 days', TODAY, 'coming')).toBe('2026-10-24')
  })

  const NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
  // Monday, December 28, to Sunday, January 3; the week after them starts on January 4.
  const WEEK = ['12-28', '12-29', '12-30', '12-31', '01-01', '01-02', '01-03'].map((d) =>
    d < '02' ? `2027-${d}` : `2026-${d}`,
  )
  const NEXT = NAMES.map((_, i) => `2027-01-${String(4 + i).padStart(2, '0')}`)

  it.each(NAMES.map((name, i) => [name, WEEK[i]!, i] as const))(
    'on a %s, takes a weekday as the first to come, and "next" as next week\'s',
    (_, today, now) => {
      NAMES.forEach((name, i) => {
        const coming = i >= now ? WEEK[i] : NEXT[i]
        for (const said of [name, `this ${name}`, name.slice(0, 3)])
          expect(parseDay(said, today, 'coming'), said).toBe(coming)
        expect(parseDay(`Next ${name}`, today, 'coming'), `next ${name}`).toBe(NEXT[i])
      })
    },
  )

  it.each(NAMES.map((name, i) => [name, WEEK[i]!, i] as const))(
    'on a %s, takes a weekday that was as the latest one, and "last" as one before today',
    (_, today, now) => {
      const before = NAMES.map((_, i) => `2026-12-${21 + i}`)
      NAMES.forEach((name, i) => {
        for (const said of [name, `this ${name}`, name.slice(0, 3)])
          expect(parseDay(said, today, 'past'), said).toBe(i <= now ? WEEK[i] : before[i])
        for (const toward of ['past', 'coming'] as const) {
          expect(parseDay(`last ${name}`, today, toward)).toBe(i < now ? WEEK[i] : before[i])
          expect(parseDay(`next ${name}`, today, toward)).toBe(NEXT[i])
        }
      })
    },
  )

  it('puts a day that was on the latest such day, over the turn of the year too', () => {
    for (const said of ['29 Dec', 'Dec 29', '29/12', 'December 29th'])
      expect([
        parseDay(said, '2026-12-29', 'past'),
        parseDay(said, '2026-12-30', 'past'),
        parseDay(said, '2027-01-02', 'past'),
        parseDay(said, '2026-12-28', 'past'),
        parseDay(said, '2026-12-30', 'coming'),
      ]).toEqual(['2026-12-29', '2026-12-29', '2026-12-29', '2025-12-29', '2027-12-29'])
    expect(parseDay('2 Jan', '2026-12-30', 'past')).toBe('2026-01-02')
    expect(parseDay('2 Jan', '2027-01-02', 'past')).toBe('2027-01-02')
    expect(parseDay('29 Feb', TODAY, 'past')).toBe('2024-02-29')
    expect(parseDay('29 Feb', '2028-02-29', 'past')).toBe('2028-02-29')
    // Said whole, or by today, it is that day.
    expect(parseDay('Dec 29 2027', '2026-12-30', 'past')).toBe('2027-12-29')
    expect(parseDay('yesterday', '2027-01-01', 'past')).toBe('2026-12-31')
    expect(parseDay('tomorrow', '2026-12-31', 'past')).toBe('2027-01-01')
    expect(parseDay('31 Apr', TODAY, 'past')).toBeNull()
  })

  it('puts a month and day without a year on the next such day', () => {
    expect(parseDay('Jan 5', TODAY, 'coming')).toBe('2027-01-05')
    expect(parseDay('5/1', TODAY, 'coming')).toBe('2027-01-05')
    expect(parseDay('Oct 21', TODAY, 'coming')).toBe('2026-10-21')
    expect(parseDay('29 Feb', TODAY, 'coming')).toBe('2028-02-29')
    expect(parseDay('Mar 3 2024', TODAY, 'coming')).toBe('2024-03-03')
    expect(parseDay('3/3/24', TODAY, 'coming')).toBe('2024-03-03')
  })

  it('refuses words that are not a day, and days that do not exist', () => {
    expect(parseDay('', TODAY, 'coming')).toBeNull()
    expect(parseDay('soon', TODAY, 'coming')).toBeNull()
    expect(parseDay('31/4', TODAY, 'coming')).toBeNull()
    expect(parseDay('2027-02-29', TODAY, 'coming')).toBeNull()
    expect(parseDay('Foo 3', TODAY, 'coming')).toBeNull()
    expect(parseDay('13/13', TODAY, 'coming')).toBeNull()
  })
})

describe('parseMonth', () => {
  it('reads a month with or without its year', () => {
    expect(parseMonth('Mar 2023', TODAY, 'coming')).toBe('2023-03')
    expect(parseMonth('2023-03', TODAY, 'coming')).toBe('2023-03')
    expect(parseMonth('03/2023', TODAY, 'coming')).toBe('2023-03')
    expect(parseMonth('March', TODAY, 'past')).toBe('2026-03')
    expect(parseMonth('Oct', TODAY, 'past')).toBe('2026-10')
    expect(parseMonth('Nov', TODAY, 'past')).toBe('2025-11')
    expect(parseMonth('March', TODAY, 'coming')).toBe('2027-03')
    expect(parseMonth('Oct', TODAY, 'coming')).toBe('2026-10')
    expect(parseMonth('now', TODAY, 'coming')).toBe('2026-10')
    expect(parseMonth('13/2023', TODAY, 'coming')).toBeNull()
    expect(parseMonth('Mar 3', TODAY, 'coming')).toBeNull()
  })
})

it('knows the length of every month', () => {
  expect(daysInMonth(2026, 2)).toBe(28)
  expect(daysInMonth(2028, 2)).toBe(29)
  expect(daysInMonth(2026, 12)).toBe(31)
})

describe('whyNotADay', () => {
  it('names a day that does not exist', () => {
    expect(whyNotADay('31/4', TODAY, 'coming')).toBe('There is no April 31.')
    expect(whyNotADay('apr 31', TODAY, 'coming')).toBe('There is no April 31.')
    expect(whyNotADay('2027-02-29', TODAY, 'coming')).toBe('There is no February 29 in 2027.')
    expect(whyNotADay('3/13', TODAY, 'coming')).toBe('There is no month 13.')
  })

  it('says how a day can be written when the words are not one', () => {
    expect(whyNotADay('soon', TODAY, 'coming')).toBe(
      'Not a day. Try Oct 29, 29/10, tomorrow or fri.',
    )
    expect(whyNotADay('soon', TODAY, 'past')).toBe(
      'Not a day. Try Oct 29, 29/10, yesterday or fri.',
    )
  })
})
