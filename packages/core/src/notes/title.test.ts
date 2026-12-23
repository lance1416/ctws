import { describe, expect, it } from 'vitest'
import { dayNoteTitle } from './title'

describe('dayNoteTitle', () => {
  it('says the day in words, and the year when it is not this one', () => {
    expect(dayNoteTitle('2026-10-22', '2026-01-01')).toBe('Notes on Thursday, October 22')
    expect(dayNoteTitle('2025-10-22', '2026-01-01')).toBe('Notes on Wednesday, October 22, 2025')
    expect(dayNoteTitle('2027-01-01', '2026-12-31')).toBe('Notes on Friday, January 1, 2027')
  })
})
