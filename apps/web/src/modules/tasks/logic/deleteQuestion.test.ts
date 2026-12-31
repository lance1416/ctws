import type { DeletionCounts } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { deleteQuestion } from './deleteQuestion'

const NOTHING: DeletionCounts = {
  savedLinks: 0,
  reminders: 0,
  connections: 0,
  connectionsWithWhy: 0,
  meetings: 0,
  messages: 0,
}

const monthly = { said: 'monthly on the 1st', nextFollows: true }
const asked = (goes: Partial<DeletionCounts>, series = monthly) =>
  deleteQuestion('Rent', { ...NOTHING, ...goes }, 0, series)
const START = 'Delete “Rent”? It repeats monthly on the 1st.'
const END = ' Delete this one, or stop the series too? You can get it back for 30 days.'

describe('the question of a task’s delete', () => {
  it('names the subtasks and what is on them', () => {
    expect(deleteQuestion('Move', NOTHING, 0, null)).toBe(
      'Delete “Move”? You can get it back for 30 days.',
    )
    expect(deleteQuestion('Move', { ...NOTHING, savedLinks: 1, reminders: 1 }, 1, null)).toBe(
      'Delete “Move” and its subtask? 1 web link and 1 reminder on it and its subtasks go too. You can get it back for 30 days.',
    )
    expect(deleteQuestion('Move', NOTHING, -1, null)).toBe(
      'Delete “Move” and all its subtasks? You can get it back for 30 days.',
    )
  })

  it('says of a repeating one that a copy goes to the next', () => {
    expect(asked({ savedLinks: 2, connections: 1 })).toBe(
      `${START} Its 2 web links and 1 connection you added go. With “Delete this one”, a copy of them goes to the next one.${END}`,
    )
    expect(asked({ connections: 1 })).toBe(
      `${START} Its 1 connection you added goes. With “Delete this one”, a copy of it goes to the next one.${END}`,
    )
  })

  it('names the kinds that are copied where a reminder, which is not, is named too', () => {
    expect(asked({ savedLinks: 1, reminders: 1 })).toBe(
      `${START} Its 1 web link and 1 reminder go. With “Delete this one”, a copy of the web link goes to the next one.${END}`,
    )
    expect(asked({ savedLinks: 2, connections: 2, reminders: 1 })).toContain(
      'a copy of the web links and connections goes to the next one.',
    )
    expect(asked({ reminders: 1 })).toBe(`${START} Its 1 reminder goes.${END}`)
  })

  it('promises no copy where there is no next one to make', () => {
    expect(asked({ savedLinks: 1 }, { ...monthly, nextFollows: false })).toBe(
      `${START} Its 1 web link goes.${END}`,
    )
  })
})
