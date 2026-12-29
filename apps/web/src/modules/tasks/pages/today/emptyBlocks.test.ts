import { describe, expect, it } from 'vitest'
import { shareOut } from './emptyBlocks'

const share = (filled: string, side: number) =>
  shareOut([...'abcdef'], (b) => !filled.includes(b), side).map((c) => c.join(''))

describe('shareOut', () => {
  it('shares out the blocks that have something, the others under the one before', () => {
    expect(share('bcd', 2)).toEqual(['ab', 'cdef'])
    expect(share('acf', 3)).toEqual(['ab', 'cde', 'f'])
  })

  it('keeps every block in one column when there is no more than one to share out', () => {
    expect(share('d', 3)).toEqual(['abcdef'])
    expect(share('', 2)).toEqual(['abcdef'])
    expect(share('abcdef', 1)).toEqual(['abcdef'])
  })
})
