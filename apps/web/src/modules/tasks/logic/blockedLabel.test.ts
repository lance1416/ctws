import { idFrom, taskId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { blockedLabel, waitingOn } from './blockedLabel'

const b = (title: string) => ({ id: idFrom(taskId, title), title })

describe('blockedLabel', () => {
  it('says nothing when nothing is in the way', () => {
    expect(blockedLabel(undefined)).toBeNull()
    expect(blockedLabel([])).toBeNull()
  })

  it('names the one blocker, because naming it answers the question on the spot', () => {
    expect(blockedLabel([b('跑通 CI')])).toBe('Blocked by “跑通 CI”')
  })

  it('names the first and COUNTS THEM ALL, not the ones it did not name', () => {
    expect(blockedLabel([b('跑通 CI'), b('写迁移'), b('补测试')])).toBe(
      'Blocked by “跑通 CI” and 2 more',
    )
  })
})

describe('waitingOn', () => {
  it('names the first, counts the rest, and has every name', () => {
    expect(waitingOn(undefined)).toBeNull()
    expect(waitingOn([b('Batch 3')])).toMatchObject({
      first: 'Waiting on Batch 3',
      more: null,
      whole: 'Waiting on Batch 3',
    })
    expect(waitingOn([b('Batch 3'), b('Batch 4'), b('Batch 5')])).toEqual({
      first: 'Waiting on Batch 3',
      more: 'and 2 more',
      rest: 'Batch 4, Batch 5',
      whole: 'Waiting on Batch 3, Batch 4, Batch 5',
    })
  })
})
