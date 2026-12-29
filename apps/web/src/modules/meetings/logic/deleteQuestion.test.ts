import { describe, expect, it } from 'vitest'
import { cancelOneQuestion, deleteQuestion, endHereQuestion } from './deleteQuestion'

describe('deleteQuestion', () => {
  it('counts what a series has already held', () => {
    expect(
      deleteQuestion({ title: 'Atlas weekly', repeats: true, held: 10, hasNotes: true, links: '' }),
    ).toBe(
      'Delete Atlas weekly? The series goes, with the 10 meetings already held. Their notes stay, as notes on their own.',
    )
    expect(
      deleteQuestion({ title: 'Atlas weekly', repeats: true, held: 1, hasNotes: false, links: '' }),
    ).toBe(
      'Delete Atlas weekly? The series goes, with the 1 meeting already held. Their notes stay, as notes on their own.',
    )
  })

  it('says only that a series held never yet goes', () => {
    expect(
      deleteQuestion({ title: 'Atlas weekly', repeats: true, held: 0, hasNotes: false, links: '' }),
    ).toBe('Delete Atlas weekly? The series goes.')
  })

  it('names a one-off’s notes only when it has some', () => {
    expect(
      deleteQuestion({
        title: 'Design review',
        repeats: false,
        held: 1,
        hasNotes: true,
        links: '',
      }),
    ).toBe('Delete Design review? The meeting goes. Its notes stay, as notes on their own.')
    expect(
      deleteQuestion({
        title: 'Design review',
        repeats: false,
        held: 0,
        hasNotes: false,
        links: '',
      }),
    ).toBe('Delete Design review? The meeting goes.')
  })
})

describe('ending some of a series', () => {
  it('asks before one is cancelled', () => {
    expect(cancelOneQuestion('Weekly review', 'Tue, Jan 5')).toBe(
      'Cancel Weekly review on Tue, Jan 5? The others stay.',
    )
  })

  it('says how many stay when the series ends at a date', () => {
    expect(endHereQuestion('Weekly review', 'Tue, Jan 5', 5)).toBe(
      'End Weekly review? Tue, Jan 5 and all later ones go. The 5 earlier ones stay, with their notes.',
    )
    expect(endHereQuestion('Weekly review', 'Tue, Jan 5', 1)).toBe(
      'End Weekly review? Tue, Jan 5 and all later ones go. The earlier one stays, with its notes.',
    )
  })
})
