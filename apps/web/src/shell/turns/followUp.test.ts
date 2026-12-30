import { describe, expect, it } from 'vitest'
import {
  followUpChip,
  followUpLine,
  followUpTone,
  nextMonday,
  replyAs,
  stepLine,
  stepOf,
} from './followUp'

// Thursday 22 October 2026.
const TODAY = '2026-10-22'

describe('a follow-up day', () => {
  it('is late once passed, soon today and tomorrow, later after', () => {
    expect(followUpTone('2026-10-21', TODAY)).toBe('late')
    expect(followUpTone(TODAY, TODAY)).toBe('soon')
    expect(followUpTone('2026-10-23', TODAY)).toBe('soon')
    expect(followUpTone('2026-10-26', TODAY)).toBe('later')
  })

  it('is said on the chip and in the sidebar', () => {
    expect(followUpChip('2026-10-21', TODAY)).toBe('Oct 21')
    expect(followUpChip('2026-10-23', TODAY)).toBe('Tomorrow')
    expect(followUpChip('2026-10-26', TODAY)).toBe('Mon, Oct 26')
    expect(followUpLine('2026-10-21', TODAY)).toBe('Follow up was Oct 21')
    expect(followUpLine('2026-10-23', TODAY)).toBe('Follow up tomorrow')
    expect(followUpLine('2026-10-26', TODAY)).toBe('Follow up Oct 26')
  })

  it('is an answer or a call back when the turn is mine', () => {
    expect(stepOf('them', 'call')).toBe('follow-up')
    expect(stepOf('me', 'email')).toBe('answer')
    expect(stepOf('me', 'call')).toBe('call-back')
    expect(stepOf('me', 'in_person')).toBe('get-back')
    expect(stepLine('get-back', '2026-10-29', TODAY)).toBe('Get back by Oct 29')
    expect(stepLine('get-back', '2026-10-23', TODAY)).toBe('Get back tomorrow')
    expect(stepLine('get-back', '2026-10-20', TODAY)).toBe('Get back was due Oct 20')
    expect(stepLine('answer', '2026-10-24', TODAY)).toBe('Answer by Sat')
    expect(stepLine('answer', '2026-10-23', TODAY)).toBe('Answer tomorrow')
    expect(stepLine('answer', '2026-10-20', TODAY)).toBe('Answer was due Oct 20')
    expect(stepLine('call-back', '2026-10-29', TODAY)).toBe('Call back Oct 29')
    expect(stepLine('call-back', '2026-10-20', TODAY)).toBe('Call back was due Oct 20')
  })

  it('is met by a call to log when I owe a call, else by a reply', () => {
    expect(replyAs({ turn: 'me', channel: 'call' }).label).toBe('Log a call')
    for (const last of [
      { turn: 'them', channel: 'call' },
      { turn: null, channel: 'call' },
      { turn: 'me', channel: 'email' },
      { turn: 'me', channel: 'in_person' },
      undefined,
    ] as const)
      expect(replyAs(last).label).toBe('Reply')
  })

  it('moves to the next Monday, a week on when today is one', () => {
    expect(nextMonday(TODAY)).toBe('2026-10-26')
    expect(nextMonday('2026-10-26')).toBe('2026-11-02')
    expect(nextMonday('2026-10-25')).toBe('2026-10-26')
  })
})
