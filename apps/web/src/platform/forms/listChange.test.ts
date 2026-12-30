import { describe, expect, it } from 'vitest'
import { changeFor, changeSaid, reversed, withDifference, withWritten } from './listChange'

const a = { id: 'a', name: 'A' }
const b = { id: 'b', name: 'B' }
const other = { id: 'a', name: 'X' }
const put = (item: typeof a) => ({ item, isGone: false })
const gone = (item: typeof a) => ({ item, isGone: true })

describe('one change to a list', () => {
  it('is that change alone, by what the server has of the item', () => {
    expect(changeFor(put(b), null, -1)).toEqual({ do: 'add', item: b })
    expect(changeFor(put(other), a, 0)).toEqual({ do: 'set', item: other, was: a })
    expect(changeFor(gone(b), b, 1)).toEqual({ do: 'remove', item: b, at: 1 })
    expect(changeFor(gone(b), null, -1)).toBeNull()
  })

  it('reads as the list after it, the others as they are', () => {
    expect(withWritten([a], put(b))).toEqual([a, b])
    expect(withWritten([a, b], put(other))).toEqual([other, b])
    expect(withWritten([a, b], gone(a))).toEqual([b])
  })

  it('is taken back by its reverse: one removed goes back to its place', () => {
    expect(reversed({ do: 'remove', item: a, at: 0 })).toEqual({ do: 'add', item: a, at: 0 })
    expect(reversed({ do: 'add', item: b })).toMatchObject({ do: 'remove', item: b })
    expect(reversed({ do: 'set', item: other, was: a })).toEqual({ do: 'set', item: a, was: other })
  })

  it('is said by what became of it', () => {
    expect(changeSaid({ do: 'add', item: b }, 'B')).toBe('B added')
    expect(changeSaid({ do: 'remove', item: a, at: 0 }, 'A')).toBe('A removed')
  })
})

describe('what differs between two lists, done to the list as it is by now', () => {
  it('leaves what another change put in or took out', () => {
    expect(withDifference(['a', 'c'], ['a'], ['a', 'b'])).toEqual(['a', 'c', 'b'])
    expect(withDifference(['a', 'b', 'c'], ['a', 'b'], ['a'])).toEqual(['a', 'c'])
    expect(withDifference([], ['a'], ['a', 'b'])).toEqual(['b'])
  })

  it('goes by what tells the items apart', () => {
    const byName = (x: typeof a) => x.name
    expect(withDifference([other, b], [other], [a], byName)).toEqual([b, a])
  })
})

describe('one put back', () => {
  it('goes where it stood, the first, one between and the last', () => {
    expect(withDifference(['b', 'c'], ['b', 'c'], ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(withDifference(['a', 'c'], ['a', 'c'], ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(withDifference(['a'], ['a'], ['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
  })
})
