import { describe, expect, it } from 'vitest'
import { lostWords } from './lostWords'

describe('lostWords', () => {
  it.each([
    [0, 0, null],
    [1, 0, '1 moved date goes back to the series.'],
    [2, 0, '2 moved dates go back to the series.'],
    [0, 1, '1 cancelled date is not kept.'],
    [2, 1, '2 moved dates go back to the series, and 1 cancelled date is not kept.'],
    [1, 3, '1 moved date goes back to the series, and 3 cancelled dates are not kept.'],
  ])('%i moved and %i cancelled', (moved, cancelled, says) => {
    expect(lostWords({ moved, cancelled })).toBe(says)
  })
})
