import { describe, expect, it } from 'vitest'
import { added, changed, listSaid, reversed, saidAt } from './lists'

const a = { id: 'a', name: 'A' }
const b = { id: 'b', name: 'B' }
const NAME = (x: { name: string }) => x.name

describe('one change to a list', () => {
  it('is that change alone, with the list as it reads after it', () => {
    expect(added([a], b)).toEqual({ items: [a, b], change: { do: 'add', item: b } })
    const other = { id: 'a', name: 'X' }
    expect(changed([a, b], a, other).items).toEqual([other, b])
    expect(changed([a, b], b, null)).toEqual({
      items: [a],
      change: { do: 'remove', item: b, at: 1 },
    })
  })

  it('is taken back by its reverse: one removed goes back to its place', () => {
    expect(reversed(changed([a, b], a, null).change!)).toEqual({ do: 'add', item: a, at: 0 })
    expect(reversed(added([a], b).change!)).toMatchObject({ do: 'remove', item: b })
    expect(reversed(changed([a], a, b).change!)).toEqual({ do: 'set', item: a, was: b })
  })

  it('is said by what became of it', () => {
    const said = listSaid<typeof a>(NAME)
    const was = { items: [a], change: null }
    expect(said(was, added([a], b))).toBe('B added')
    expect(said(was, changed([a], a, null))).toBe('A removed')
  })

  it('that failed is said at the one it was of, or where one is added', () => {
    const failing = (words: ReturnType<typeof added<typeof a>>) => ({
      shown: { items: [a], change: null },
      saving: false,
      save: () => {},
      notSaved: { words, why: null, offline: false, onRetry: null, onClose: () => {} },
    })
    const removed = failing(changed([a], a, null))
    expect(saidAt(removed, 'a', NAME).notSaved?.words).toBe('A removed')
    expect(saidAt(removed, null, NAME).notSaved).toBeNull()
    const one = failing(added([a], b))
    expect(saidAt(one, 'a', NAME).notSaved).toBeNull()
    expect(saidAt(one, null, NAME).notSaved?.words).toBe('B')
  })
})
