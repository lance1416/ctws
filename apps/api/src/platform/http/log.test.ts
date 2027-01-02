import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { workLog } from './log'

const START = new Date('2027-01-02T10:00:00Z')
const MINUTE = 60_000
let now: Date
let lines: unknown[]
const at = (minutes: number) => (now = new Date(START.getTime() + minutes * MINUTE))
const failure = (code: string, message = 'Marsh Lane') =>
  Object.assign(new Error(message), { code })

beforeEach(() => {
  now = START
  lines = []
  vi.spyOn(console, 'error').mockImplementation((line) => void lines.push(JSON.parse(line)))
})
afterEach(() => vi.restoreAllMocks())

it('says which work failed and why, and no word of the message', () => {
  workLog(() => now)('teams', failure('42P01', 'Marsh Lane\n    at Owen Park'))
  expect(lines).toEqual([
    {
      time: START.toISOString(),
      level: 'error',
      work: 'teams',
      cause: { name: 'Error', code: '42P01', at: expect.any(Array) },
    },
  ])
  expect(JSON.stringify(lines)).not.toMatch(/Marsh Lane|Owen Park/)
})

it('says the same failure once an hour, however often it comes', () => {
  const failed = workLog(() => now)
  for (let minute = 0; minute <= 120; minute++) {
    at(minute)
    failed('teams', failure('42P01', `try ${minute}`))
  }
  expect(lines).toHaveLength(3)
})

it('says another failure, and the same one of other work, at once', () => {
  const failed = workLog(() => now)
  failed('teams', failure('42P01'))
  failed('teams', failure('55P03'))
  failed('files', failure('42P01'))
  at(1)
  failed('teams', failure('42P01'))
  failed('teams', failure('55P03'))
  expect(lines).toHaveLength(3)
})

it('says the first of several, and takes more of them for the same failure', () => {
  const failed = workLog(() => now)
  failed('teams', new AggregateError([failure('55P03')], '1 of 2'))
  failed('teams', new AggregateError([failure('55P03'), failure('55P03')], '2 of 2'))
  expect(lines).toMatchObject([{ cause: { name: 'AggregateError', first: { code: '55P03' } } }])
})
