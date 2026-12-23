import { expect, test } from 'vitest'
import { inTurn, newerWaits } from './inTurn'

test('writes of one key go one at a time, past one that failed; another key does not wait', async () => {
  const sent: string[] = []
  let fail!: (e: Error) => void
  const first = inTurn('a', () => {
    sent.push('a1')
    return new Promise<void>((_, reject) => (fail = reject))
  })
  let land!: () => void
  const second = inTurn('a', () => {
    sent.push('a2')
    return new Promise<void>((resolve) => (land = resolve))
  })
  await inTurn('b', async () => void sent.push('b1'))
  expect(sent).toEqual(['a1', 'b1'])
  fail(new TypeError('offline'))
  await expect(first).rejects.toThrow('offline')
  expect(newerWaits('a')).toBe(true)
  await expect.poll(() => sent).toEqual(['a1', 'b1', 'a2'])
  land()
  await second
  await expect.poll(() => newerWaits('a')).toBe(false)
})
