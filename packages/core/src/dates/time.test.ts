import { describe, expect, it } from 'vitest'
import { parseTime } from './time'

describe('parseTime', () => {
  it.each([
    ['16:30', '16:30'],
    ['1630', '16:30'],
    ['16.30', '16:30'],
    ['930', '09:30'],
    ['9', '09:00'],
    ['9.30', '09:30'],
    ['16', '16:00'],
    ['9:05', '09:05'],
    ['00:00', '00:00'],
    [' 4:58 PM ', '16:58'],
    ['4pm', '16:00'],
    ['12 am', '00:00'],
    ['12:15 pm', '12:15'],
  ])('reads %j as %s', (typed, time) => {
    expect(parseTime(typed)).toBe(time)
  })

  it.each(['', '2570', '24:00', '25', '16:3', '16:60', '13 pm', '0 am', 'noon', '16:30:00', '-1'])(
    'refuses %j',
    (typed) => {
      expect(parseTime(typed)).toBeNull()
    },
  )
})
