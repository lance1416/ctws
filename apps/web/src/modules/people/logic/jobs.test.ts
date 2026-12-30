import { expect, it } from 'vitest'
import { heldWords } from './jobs'

it('says when a job was held, as far as it is known', () => {
  expect(heldWords({ from: '2024-02', to: null })).toBe('Since Feb 2024')
  expect(heldWords({ from: '2019-02', to: '2020-03' })).toBe('Feb 2019 to Mar 2020')
  expect(heldWords({ from: null, to: '2020-03' })).toBe('To Mar 2020')
  expect(heldWords({ from: null, to: null })).toBeNull()
})
