import { describe, expect, it } from 'vitest'
import { changedAt, heldWords, listSaid, withAt } from './jobs'

describe('one change to a list', () => {
  it('is found where it was made', () => {
    expect(changedAt(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1)
    expect(changedAt(['a', 'b', 'c'], ['a', 'c'])).toBe(1)
    expect(changedAt(['a'], ['a', 'b'])).toBe(1)
    expect(changedAt(['a'], ['a'])).toBe(-1)
  })

  it('replaces one, takes one out, or adds one at the end', () => {
    expect(withAt(['a', 'b'], 0, 'x')).toEqual(['x', 'b'])
    expect(withAt(['a', 'b'], 0, null)).toEqual(['b'])
    expect(withAt(['a', 'b'], 2, 'c')).toEqual(['a', 'b', 'c'])
  })

  it('is said by what became of it', () => {
    const said = listSaid('Job')
    expect([said([], ['a']), said(['a'], ['b']), said(['a'], [])]).toEqual([
      'Job added',
      'Job changed',
      'Job removed',
    ])
  })
})

it('says when a job was held, as far as it is known', () => {
  expect(heldWords({ from: '2024-02', to: null })).toBe('Since Feb 2024')
  expect(heldWords({ from: '2019-02', to: '2020-03' })).toBe('Feb 2019 to Mar 2020')
  expect(heldWords({ from: null, to: '2020-03' })).toBe('To Mar 2020')
  expect(heldWords({ from: null, to: null })).toBeNull()
})
