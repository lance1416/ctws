import { idFrom, taskId } from '@ctws/contracts'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { FOUND, IN_A_PROJECT, isTakenHere, takesOff, TODAY } from './ownWrites'

const id = (n: number) => idFrom(taskId, `01a2d691-1ae1-74f4-a685-56a3a30491f${n}`)
const [hall, paint, van, coat] = [id(1), id(2), id(3), id(4)]
/** The hall has the paint, which has its first coat; the van is beside them. */
const TREE = [
  { id: hall, parentId: null },
  { id: paint, parentId: hall },
  { id: coat, parentId: paint },
  { id: van, parentId: null },
]

beforeAll(() => void vi.useFakeTimers())
// No write of one test is fresh in the next.
afterEach(() => void vi.advanceTimersByTime(60_000))
afterAll(() => void vi.useRealTimers())

const write = (of: typeof hall, ...fields: Parameters<typeof takesOff>[1]) =>
  takesOff(of, fields, Promise.resolve())
const isTaken = (leavesBy: typeof TODAY, isWriting = false) =>
  isTakenHere(paint, leavesBy, [TREE], isWriting)

it('a list loses a task to the person only by what can take it off that list', async () => {
  await write(paint, 'scheduledOn')
  expect(isTaken(IN_A_PROJECT)).toBe(false)
  expect(isTaken(TODAY)).toBe(true)
  await write(paint, 'projectId')
  expect(isTaken(IN_A_PROJECT)).toBe(true)
})

it('the name can take a task off a list that is searched, and its notes off none', async () => {
  await write(paint, 'notes')
  expect(isTaken(FOUND)).toBe(false)
  await write(paint, 'title')
  expect(isTaken(TODAY)).toBe(false)
  expect(isTaken(FOUND)).toBe(true)
})

it('a write to another task does not count', async () => {
  await write(van, 'projectId', 'status', 'deleted')
  for (const leavesBy of [IN_A_PROJECT, TODAY, FOUND]) expect(isTaken(leavesBy)).toBe(false)
})

it('a task goes along with the one it is under, which takes only its place with it', async () => {
  await write(hall, 'status', 'dueAt')
  expect(isTaken(TODAY)).toBe(false)
  await write(hall, 'deleted')
  expect(isTaken(IN_A_PROJECT)).toBe(true)
  expect(isTaken(TODAY)).toBe(true)
})

it('the last of what is under a task finishes it: off a list of open tasks, not off a project', async () => {
  await write(coat, 'status')
  expect(isTaken(IN_A_PROJECT)).toBe(false)
  expect(isTaken(TODAY)).toBe(true)
})

it('counts for two seconds after the answer, and as long as the lists are read again', async () => {
  let answer = () => {}
  const sent = takesOff(paint, ['deleted'], new Promise<void>((done) => (answer = done)))
  vi.advanceTimersByTime(10_000)
  expect(isTaken(IN_A_PROJECT)).toBe(false)
  expect(isTaken(IN_A_PROJECT, true)).toBe(true)
  answer()
  await sent
  await Promise.resolve()
  expect(isTaken(IN_A_PROJECT)).toBe(true)
  vi.advanceTimersByTime(2_000)
  expect(isTaken(IN_A_PROJECT)).toBe(false)
  expect(isTaken(IN_A_PROJECT, true)).toBe(true)
})
