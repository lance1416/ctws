import type { DeletionCounts } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { goesWords } from './useGoes'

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
    expect(goesWords(counts({ messages: 1 }))).toBe(' Its place in 1 message goes.')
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
      ' Their 2 web links, 1 reminder, 3 connections (1 with a reason), 2 jobs and places in 3 meetings and 5 messages go.',
    )
    expect(goesWords(counts({ savedLinks: 2, connections: 1 }))).toBe(
      ' Its 2 web links and 1 connection go.',
    )
    expect(goesWords(counts({ meetings: 2 }), { whose: 'Their' })).toBe(
      ' Their places in 2 meetings go.',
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
    expect(goesWords('uncounted', { connectionsStay: true })).toBe(
      ' Its web links and reminder go too.',
    )
  })
})
