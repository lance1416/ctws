import { describe, expect, it, vi } from 'vitest'
import { makeOnce } from './makeOnce'

type Made = { id: number; name: string }
const setup = () => {
  let ids = 0
  const make = vi.fn(async (name: string): Promise<Made> => ({ id: ++ids, name }))
  const change = vi.fn(async (m: Made, name: string): Promise<Made> => ({ ...m, name }))
  return { make, change, save: makeOnce(make, change) }
}
const fine = async () => {}
const fails = async () => {
  throw new Error('no')
}

describe('makeOnce', () => {
  it('changes what a half-done try made, until the rest goes through', async () => {
    const { make, change, save } = setup()
    await expect(save('a', fails)).rejects.toThrow('no')
    await expect(save('b', fails)).rejects.toThrow('no')
    await expect(save('c', fine)).resolves.toEqual({ id: 1, name: 'c' })
    expect([make.mock.calls.length, change.mock.calls.length]).toEqual([1, 2])
  })

  it('makes a new one after one that is whole', async () => {
    const { save } = setup()
    await save('a', fine)
    await expect(save('a', fine)).resolves.toEqual({ id: 2, name: 'a' })
  })
})
