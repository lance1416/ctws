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

it('says each cause of several failures once, and is the same with more of them', () => {
  const failed = workLog(() => now)
  const [busy, gone] = [() => failure('55P03'), () => failure('42P01', 'Owen Park')]
  const several = (...errors: Error[]) => new AggregateError(errors, 'Marsh Lane')
  failed('teams', several(busy(), gone(), busy()))
  failed('teams', several(busy(), busy(), gone(), gone()))
  expect(lines).toMatchObject([
    { cause: { name: 'AggregateError', errors: [{ code: '55P03' }, { code: '42P01' }] } },
  ])
  expect(JSON.stringify(lines)).not.toMatch(/Marsh Lane|Owen Park/)
  failed('teams', several(busy()))
  expect(lines).toHaveLength(2)
})

it('says two failures apart that differ only in where they come from', () => {
  const failed = workLog(() => now)
  const [one, other] = [() => new Error('Marsh Lane'), () => new Error('Marsh Lane')]
  for (const error of [one, other, one, other]) failed('teams', error())
  expect(lines).toHaveLength(2)
  failed('files', new AggregateError([one(), other(), one()], 'Marsh Lane'))
  expect(lines[2]).toMatchObject({ cause: { errors: [{}, {}] } })
})

it('tells two queries that fail apart by who asked, as all fail in the same library', () => {
  const failed = workLog(() => now)
  const query = (asker: string, line: number, inLibrary = 1) => {
    const error = failure('42601')
    error.stack = [
      'Error: Marsh Lane',
      ...Array<string>(inLibrary).fill(
        '    at Query.run (file:///app/node_modules/drizzle-orm/session.js:73:11)',
      ),
      `    at process.processTicksAndRejections (node:internal/process/task_queues:${line}:5)`,
      `    at async ${asker} (file:///app/dist/server.js:${line}:3)`,
    ].join('\n')
    return error
  }
  failed('teams', query('homeOfOwner', 10))
  failed('teams', query('removeForEver', 20))
  failed('teams', query('homeOfOwner', 10))
  expect(lines).toHaveLength(2)
  // However long the way through the library.
  failed('files', query('homeOfOwner', 10, 12))
  failed('files', query('removeForEver', 10, 12))
  expect(lines).toHaveLength(4)
  expect(JSON.stringify(lines[3])).toContain('removeForEver')
})
