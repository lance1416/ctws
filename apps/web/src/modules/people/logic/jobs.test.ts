import { expect, it } from 'vitest'
import { heldWords, inOrder } from './jobs'

it('says when a job was held, as far as it is known', () => {
  expect(heldWords({ from: '2024-02', to: null })).toBe('Since Feb 2024')
  expect(heldWords({ from: '2019-02', to: '2020-03' })).toBe('Feb 2019 to Mar 2020')
  expect(heldWords({ from: null, to: '2020-03' })).toBe('To Mar 2020')
  expect(heldWords({ from: null, to: null })).toBeNull()
})

it('starts with the job a list names them by, and ends with those they had', () => {
  const job = (title: string, from: string | null, to: string | null = null) => ({
    title,
    from,
    to,
  })
  const jobs = [
    job('Assistant', '2014-09', '2018-06'),
    job('Principal engineer', '2023-05'),
    job('Adviser', null),
    job('Treasurer', '2022-01'),
  ]
  expect(inOrder(jobs).map((j) => j.title)).toEqual([
    'Treasurer',
    'Principal engineer',
    'Adviser',
    'Assistant',
  ])
})
