import { expect, it } from 'vitest'
import { endWords } from './endWords'

const TODAY = '2026-12-29'

it('says the day and what is left till it, with the year when it is another one', () => {
  expect(endWords('2027-01-31', TODAY, false)).toEqual({
    says: 'Ends Sun, Jan 31, 2027',
    left: '33 days left',
    late: false,
  })
  expect(endWords('2026-12-30', TODAY, false)).toMatchObject({
    says: 'Ends Wed, Dec 30',
    left: '1 day left',
  })
  expect(endWords(TODAY, TODAY, false)).toEqual({ says: 'Ends today', left: null, late: false })
})

it('is late once the day has gone, unless the project is archived', () => {
  const says = 'Was to end Dec 20'
  expect(endWords('2026-12-20', TODAY, false)).toEqual({ says, left: null, late: true })
  expect(endWords('2026-12-20', TODAY, true)).toEqual({ says, left: null, late: false })
})
