import { describe, expect, it } from 'vitest'
import { yearTyped } from './YearBox'

describe('a typed year', () => {
  it.each(['', '1', '199'])('is not one yet at %j', (text) => {
    expect(yearTyped(text)).toBeNull()
  })

  it('is one when whole, and in reach of a birth', () => {
    expect(yearTyped('1988')).toBe(1988)
    expect(yearTyped('1300')).toBeNull()
    expect(yearTyped('9999')).toBeNull()
  })
})
