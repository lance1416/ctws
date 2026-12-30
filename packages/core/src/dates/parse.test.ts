import { describe, expect, it } from 'vitest'
import { daysInMonth, parseDay, parseMonth, whyNotADay } from './parse'

// A Wednesday.
const TODAY = '2026-10-21'

describe('parseDay', () => {
  it("reads the ways the requirement lists, and today's words", () => {
    expect(parseDay('Oct 29', TODAY)).toBe('2026-10-29')
    expect(parseDay('29 Oct', TODAY)).toBe('2026-10-29')
    expect(parseDay('29/10', TODAY)).toBe('2026-10-29')
    expect(parseDay('2026-10-29', TODAY)).toBe('2026-10-29')
    expect(parseDay('tomorrow', TODAY)).toBe('2026-10-22')
    expect(parseDay('fri', TODAY)).toBe('2026-10-23')
    expect(parseDay('today', TODAY)).toBe(TODAY)
    expect(parseDay('next week', TODAY)).toBe('2026-10-26')
    expect(parseDay('in 3 days', TODAY)).toBe('2026-10-24')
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
          expect(parseDay(said, today), said).toBe(coming)
        expect(parseDay(`Next ${name}`, today), `next ${name}`).toBe(NEXT[i])
      })
    },
  )

  it('puts a month and day without a year on the next such day', () => {
    expect(parseDay('Jan 5', TODAY)).toBe('2027-01-05')
    expect(parseDay('5/1', TODAY)).toBe('2027-01-05')
    expect(parseDay('Oct 21', TODAY)).toBe('2026-10-21')
    expect(parseDay('29 Feb', TODAY)).toBe('2028-02-29')
    expect(parseDay('Mar 3 2024', TODAY)).toBe('2024-03-03')
    expect(parseDay('3/3/24', TODAY)).toBe('2024-03-03')
  })

  it('refuses words that are not a day, and days that do not exist', () => {
    expect(parseDay('', TODAY)).toBeNull()
    expect(parseDay('soon', TODAY)).toBeNull()
    expect(parseDay('31/4', TODAY)).toBeNull()
    expect(parseDay('2027-02-29', TODAY)).toBeNull()
    expect(parseDay('Foo 3', TODAY)).toBeNull()
    expect(parseDay('13/13', TODAY)).toBeNull()
  })
})

describe('parseMonth', () => {
  it('reads a month with or without its year', () => {
    expect(parseMonth('Mar 2023', TODAY)).toBe('2023-03')
    expect(parseMonth('2023-03', TODAY)).toBe('2023-03')
    expect(parseMonth('03/2023', TODAY)).toBe('2023-03')
    expect(parseMonth('March', TODAY)).toBe('2026-03')
    expect(parseMonth('now', TODAY)).toBe('2026-10')
    expect(parseMonth('13/2023', TODAY)).toBeNull()
    expect(parseMonth('Mar 3', TODAY)).toBeNull()
  })
})

it('knows the length of every month', () => {
  expect(daysInMonth(2026, 2)).toBe(28)
  expect(daysInMonth(2028, 2)).toBe(29)
  expect(daysInMonth(2026, 12)).toBe(31)
})

describe('whyNotADay', () => {
  it('names a day that does not exist', () => {
    expect(whyNotADay('31/4', TODAY)).toBe('There is no April 31.')
    expect(whyNotADay('apr 31', TODAY)).toBe('There is no April 31.')
    expect(whyNotADay('2027-02-29', TODAY)).toBe('There is no February 29 in 2027.')
    expect(whyNotADay('3/13', TODAY)).toBe('There is no month 13.')
  })

  it('says how a day can be written when the words are not one', () => {
    expect(whyNotADay('soon', TODAY)).toBe('Not a day. Try Oct 29, 29/10, tomorrow or fri.')
  })
})
