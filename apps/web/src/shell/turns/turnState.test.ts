import { describe, expect, it } from 'vitest'
import { turnState } from './turnState'

// Thursday 22 October 2026.
const TODAY = '2026-10-22'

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
    expect(turnState(waits('2026-10-21'), TODAY)).toEqual({
      kind: 'late',
      words: 'Follow up was Oct 21',
      day: 'Oct 21',
    })
    expect(turnState(waits('2026-10-26'), TODAY)).toEqual({
      kind: 'awaiting',
      words: 'Awaiting reply',
    })
    expect(turnState(waits(null), TODAY)).toEqual({ kind: 'awaiting', words: 'Awaiting reply' })
    expect(turnState({ channel: 'email', awaiting: null, yourTurn: true }, TODAY)).toEqual({
      kind: 'yourTurn',
      words: 'Your turn',
    })
    expect(turnState({ channel: 'email', awaiting: null, yourTurn: false }, TODAY)).toBeNull()
  })

  it('says the day of an answer or a call back of mine, late once it has passed', () => {
    expect(turnState(waits('2026-10-24', 'me'), TODAY)).toEqual({
      kind: 'yourTurn',
      words: 'Answer by Sat',
    })
    expect(turnState(waits('2026-10-29', 'me', 'call'), TODAY)).toEqual({
      kind: 'callBack',
      words: 'Call back Oct 29',
    })
    expect(turnState(waits('2026-10-20', 'me'), TODAY)).toEqual({
      kind: 'late',
      words: 'Answer was due Oct 20',
      day: 'Oct 20',
    })
  })
})
