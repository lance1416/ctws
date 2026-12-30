import { describe, expect, it } from 'vitest'
import { endsWait, foldMessages, rowState, titleOf } from './threads'

// Thursday 22 October 2026.
const TODAY = '2026-10-22'

describe('a thread’s title', () => {
  it('is its own, else what it was and who with', () => {
    const acme = { type: 'organisation', id: 'o', name: 'Acme Studio', role: null } as const
    expect(titleOf({ title: 'Onsite dates', titleChannel: 'email' }, acme)).toBe('Onsite dates')
    expect(titleOf({ title: null, titleChannel: 'message' }, acme)).toBe(
      'Messages with Acme Studio',
    )
    expect(titleOf({ title: null, titleChannel: 'email' }, null)).toBe('Email')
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

describe('endsWait', () => {
  const message = (id: string, occurredAt: string, turn: 'them' | null = null) => ({
    id,
    occurredAt,
    turn,
  })
  const thread = [
    message('a', '2026-10-01T09:00:00Z'),
    message('b', '2026-10-02T09:00:00Z', 'them'),
  ]

  it('is the latest dated before another, or another dated after it', () => {
    expect(endsWait(thread, 'b', '2026-09-30T09:00:00Z')).toBe(true)
    expect(endsWait(thread, 'a', '2026-10-03T09:00:00Z')).toBe(true)
  })

  it('is not a new date that leaves the order, or a thread that waits for nothing', () => {
    expect(endsWait(thread, 'b', '2026-10-01T10:00:00Z')).toBe(false)
    expect(endsWait(thread, 'a', '2026-10-02T08:00:00Z')).toBe(false)
    expect(endsWait([message('a', '2026-10-01T09:00:00Z')], 'a', '2027-01-01T09:00:00Z')).toBe(
      false,
    )
  })
})
