import { expect, it } from 'vitest'
import { lengthWords } from './length'

it('says a length in hours and minutes, neither when it is none', () => {
  expect([30, 60, 90, 1439].map(lengthWords)).toEqual([
    '30 min',
    '1 h',
    '1 h 30 min',
    '23 h 59 min',
  ])
})
