import { describe, expect, it } from 'vitest'
import { foldMessages, rowState, titleOf } from './threads'

// Thursday 22 October 2026.
const TODAY = '2026-10-22'

describe('a thread’s title', () => {
  it('is its own, else the channel and the first name of who it was with', () => {
    expect(titleOf({ title: 'Onsite dates', titleChannel: 'email' }, 'Lena Fischer')).toBe(
      'Onsite dates',
    )
    expect(titleOf({ title: null, titleChannel: 'call' }, 'Lena Fischer')).toBe('Call with Lena')
    expect(titleOf({ title: null, titleChannel: 'in_person' }, '陈思远')).toBe('Met 陈思远')
    expect(titleOf({ title: null, titleChannel: 'email' }, null)).toBe('No subject')
  })
})

describe('how a thread stands', () => {
  const waits = (
    followUpOn: string | null,
    turn: 'them' | 'me' = 'them',
    channel: 'email' | 'call' = 'email',
  ) => ({
    channel,
    awaiting: { turn, messageId: 'm', followUpOn, waitingDays: 2, daysToFollowUp: null },
    yourTurn: false,
  })

  it('waits, late once its follow-up day has passed, or is mine to answer', () => {
    expect(rowState(waits('2026-10-21'), TODAY)).toEqual({
      kind: 'late',
      words: 'Follow up was Oct 21',
      day: 'Oct 21',
    })
    expect(rowState(waits('2026-10-26'), TODAY)).toEqual({
      kind: 'awaiting',
      words: 'Awaiting reply',
    })
    expect(rowState(waits(null), TODAY)).toEqual({ kind: 'awaiting', words: 'Awaiting reply' })
    expect(rowState({ channel: 'email', awaiting: null, yourTurn: true }, TODAY)).toEqual({
      kind: 'yourTurn',
      words: 'Your turn',
    })
    expect(rowState({ channel: 'email', awaiting: null, yourTurn: false }, TODAY)).toBeNull()
  })

  it('says the day of an answer or a call back of mine, late once it has passed', () => {
    expect(rowState(waits('2026-10-24', 'me'), TODAY)).toEqual({
      kind: 'yourTurn',
      words: 'Answer by Sat',
    })
    expect(rowState(waits('2026-10-29', 'me', 'call'), TODAY)).toEqual({
      kind: 'callBack',
      words: 'Call back Oct 29',
    })
    expect(rowState(waits('2026-10-20', 'me'), TODAY)).toEqual({
      kind: 'late',
      words: 'Answer was due Oct 20',
      day: 'Oct 20',
    })
  })
})

describe('a thread’s messages, read top to bottom', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `m${i + 1}`)

  it('open the first and the latest; one or two between are a line each', () => {
    expect(foldMessages(ids(1))).toEqual([{ open: 'm1' }])
    expect(foldMessages(ids(2))).toEqual([{ open: 'm1' }, { open: 'm2' }])
    expect(foldMessages(ids(5))).toEqual([
      { open: 'm1' },
      { line: 'm2' },
      { line: 'm3' },
      { line: 'm4' },
      { open: 'm5' },
    ])
  })

  it('fold more than three between into one, but the last two of them', () => {
    expect(foldMessages(ids(9))).toEqual([
      { open: 'm1' },
      { more: ['m2', 'm3', 'm4', 'm5', 'm6'] },
      { line: 'm7' },
      { line: 'm8' },
      { open: 'm9' },
    ])
  })

  it('open one asked for, and fold around it', () => {
    expect(foldMessages(ids(9), new Set(['m4']))).toEqual([
      { open: 'm1' },
      { line: 'm2' },
      { line: 'm3' },
      { open: 'm4' },
      { more: ['m5', 'm6'] },
      { line: 'm7' },
      { line: 'm8' },
      { open: 'm9' },
    ])
  })
})
