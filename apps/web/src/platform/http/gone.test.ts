import { describe, expect, it } from 'vitest'
import { ApiError } from './api'
import { isUnread } from './gone'

const down = new ApiError(503, 'Down')
const gone = new ApiError(404, 'Not here')

describe('isUnread', () => {
  it('says so when a read failed and nothing was read before', () => {
    expect(isUnread({ data: undefined, error: down })).toBe(true)
  })
  it('leaves what is there when a later read failed, an empty list too', () => {
    expect(isUnread({ data: ['Ana'], error: down })).toBe(false)
    expect(isUnread({ data: [], error: down })).toBe(false)
  })
  it('does not leave what the server says is gone', () => {
    expect(isUnread({ data: ['Ana'], error: gone })).toBe(true)
  })
  it('is not said of a read under way, or one that came', () => {
    expect(isUnread({ data: undefined, error: null })).toBe(false)
    expect(isUnread({ data: [], error: null })).toBe(false)
  })
})
