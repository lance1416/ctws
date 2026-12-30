import type { DeletionCounts } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { goesWords, namedWords } from './useGoes'

const counts = (given: Partial<DeletionCounts>): DeletionCounts => ({
  savedLinks: 0,
  reminders: 0,
  connections: 0,
  connectionsWithWhy: 0,
  meetings: 0,
  messages: 0,
  ...given,
})

describe('goesWords', () => {
  it('says nothing when nothing else goes', () => {
    expect(goesWords(counts({}))).toBe('')
    expect(goesWords(counts({}), { on: 'it and its tasks' })).toBe('')
  })

  it('names one thing as one', () => {
    expect(goesWords(counts({ reminders: 1 }))).toBe(' Its 1 reminder goes.')
    expect(goesWords(counts({ savedLinks: 1 }))).toBe(' Its 1 web link goes.')
    expect(goesWords(counts({ messages: 1 }))).toBe('')
    expect(goesWords(counts({}), { whose: 'Their', roles: 1 })).toBe(' Their 1 job goes.')
  })

  it('names all that goes in one sentence, and leaves out each nought', () => {
    expect(
      goesWords(
        counts({
          savedLinks: 2,
          reminders: 1,
          connections: 3,
          connectionsWithWhy: 1,
          meetings: 3,
          messages: 5,
        }),
        { whose: 'Their', roles: 2 },
      ),
    ).toBe(
      ' Their 2 web links, 1 reminder, 3 connections you added (1 with a reason) and 2 jobs go.',
    )
    expect(goesWords(counts({ savedLinks: 2, connections: 1 }))).toBe(
      ' Its 2 web links and 1 connection you added go.',
    )
  })

  it('says where the things are when some are on others that go too', () => {
    expect(goesWords(counts({ savedLinks: 3, reminders: 2 }), { on: 'it and its tasks' })).toBe(
      ' 3 web links and 2 reminders on it and its tasks go too.',
    )
  })

  it('names the kinds, with no number, when they could not be counted', () => {
    expect(goesWords('uncounted', { whose: 'Their' })).toBe(
      ' Their web links, reminder and connections go too.',
    )
  })
})

describe('namedWords', () => {
  it('says where a name stays, of messages and of meetings', () => {
    expect(namedWords(counts({}), 'Their')).toBe('')
    expect(namedWords(counts({ messages: 3 }), 'Its')).toBe(' Its name stays on 3 messages.')
    expect(namedWords(counts({ messages: 1, meetings: 2 }), 'Their')).toBe(
      ' Their name stays on 1 message. In 2 meetings, their name stays on the dates already held and goes from those to come.',
    )
  })

  it('says it with no number when they could not be counted', () => {
    expect(namedWords('uncounted', 'Their')).toBe(
      ' Their name stays on messages and on meetings already held.',
    )
  })
})
