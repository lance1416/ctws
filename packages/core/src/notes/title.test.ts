import { describe, expect, it } from 'vitest'
import { dayNoteShortTitle, dayNoteTitle } from './title'

describe('dayNoteTitle', () => {
  it('says the day in words, and the year when it is not this one', () => {
    expect(dayNoteTitle('2026-10-22', '2026-01-01')).toBe('Notes on Thursday, October 22')
    expect(dayNoteTitle('2025-10-22', '2026-01-01')).toBe('Notes on Wednesday, October 22, 2025')
    expect(dayNoteTitle('2027-01-01', '2026-12-31')).toBe('Notes on Friday, January 1, 2027')
  })
})

describe('dayNoteShortTitle', () => {
  it('is the short date, with the year only when it is not that of today', () => {
    expect(dayNoteShortTitle('2026-10-22', '2026-01-01')).toBe('Thu, Oct 22')
    expect(dayNoteShortTitle('2025-10-22', '2026-01-01')).toBe('Wed, Oct 22, 2025')
  })
})
