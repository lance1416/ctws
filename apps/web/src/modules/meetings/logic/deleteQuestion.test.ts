import { describe, expect, it } from 'vitest'
import { cancelOneQuestion, deleteQuestion, endHereQuestion } from './deleteQuestion'

describe('deleteQuestion', () => {
  it('counts what a series has already held', () => {
    expect(
      deleteQuestion({ title: 'Atlas weekly', repeats: true, held: 10, hasNotes: true, also: '' }),
    ).toBe(
      'Delete Atlas weekly? The series goes, with the 10 meetings already held. Their notes stay, as notes on their own. You can get it back for 30 days.',
    )
    expect(
      deleteQuestion({ title: 'Atlas weekly', repeats: true, held: 1, hasNotes: false, also: '' }),
    ).toBe(
      'Delete Atlas weekly? The series goes, with the 1 meeting already held. Their notes stay, as notes on their own. You can get it back for 30 days.',
    )
  })

  it('says only that a series held never yet goes', () => {
    expect(
      deleteQuestion({ title: 'Atlas weekly', repeats: true, held: 0, hasNotes: false, also: '' }),
    ).toBe('Delete Atlas weekly? The series goes. You can get it back for 30 days.')
  })

  it('names a one-off’s notes only when it has some', () => {
    expect(
      deleteQuestion({
        title: 'Design review',
        repeats: false,
        held: 1,
        hasNotes: true,
        also: '',
      }),
    ).toBe(
      'Delete Design review? Its notes stay, as notes on their own. You can get it back for 30 days.',
    )
    expect(
      deleteQuestion({
        title: 'Design review',
        repeats: false,
        held: 0,
        hasNotes: false,
        also: '',
      }),
    ).toBe('Delete Design review? You can get it back for 30 days.')
  })
})

describe('what else goes with a meeting', () => {
  it('is named before the last sentence', () => {
    expect(
      deleteQuestion({
        title: 'Atlas weekly',
        repeats: true,
        held: 2,
        hasNotes: false,
        also: ' Its 1 web link and 1 reminder go.',
      }),
    ).toBe(
      'Delete Atlas weekly? The series goes, with the 2 meetings already held. Their notes stay, as notes on their own. Its 1 web link and 1 reminder go. You can get it back for 30 days.',
    )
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
      'End Weekly review? Tue, Jan 5 and all later ones go. The 5 earlier ones stay, with their notes. You can get them back for 30 days.',
    )
    expect(endHereQuestion('Weekly review', 'Tue, Jan 5', 1)).toBe(
      'End Weekly review? Tue, Jan 5 and all later ones go. The earlier one stays, with its notes. You can get them back for 30 days.',
    )
  })
})
