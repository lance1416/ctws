import { describe, expect, it } from 'vitest'
import { nextWords } from './nextWords'

const TODAY = '2026-10-22'

describe('what is next with an organisation', () => {
  it('reads as the Next column has it', () => {
    expect(nextWords({ kind: 'follow-up', on: '2026-10-26', late: false }, TODAY)).toEqual({
      text: 'Follow up Oct 26',
      tone: 'later',
    })
    expect(nextWords({ kind: 'follow-up', on: '2026-10-20', late: true }, TODAY)).toEqual({
      text: 'Follow up late',
      tone: 'late',
    })
    expect(nextWords({ kind: 'no-reply', days: 9 }, TODAY)).toEqual({
      text: 'No reply, 9 days',
      tone: 'soon',
    })
    expect(nextWords({ kind: 'your-turn', channel: 'email', on: null }, TODAY)).toEqual({
      text: 'Your turn',
      tone: 'soon',
    })
    expect(nextWords({ kind: 'your-turn', channel: 'call', on: '2026-10-26' }, TODAY)).toEqual({
      text: 'Call back Mon',
      tone: 'soon',
    })
    expect(nextWords({ kind: 'your-turn', channel: 'email', on: '2026-10-20' }, TODAY)).toEqual({
      text: 'Answer was due Oct 20',
      tone: 'late',
    })
    expect(nextWords({ kind: 'nothing' }, TODAY)).toBeNull()
  })
})
