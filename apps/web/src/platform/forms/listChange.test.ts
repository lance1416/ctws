import { describe, expect, it } from 'vitest'
import { changeFor, changeSaid, reversed, withWritten } from './listChange'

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
