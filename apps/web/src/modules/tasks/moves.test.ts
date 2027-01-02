import { idFrom, projectId, stageId, type TaskId, taskId, workspaceId } from '@ctws/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { call } from '../../platform/http/api'
import { space } from '../../platform/http/space'
import { giveOwnBack, moveTask, patchTask } from './api'
import { stagesLost } from './logic/tree/applyMove'

vi.mock('../../platform/http/api', async (original) => ({ ...(await original()), call: vi.fn() }))

const server = vi.mocked<(...asked: unknown[]) => Promise<unknown>>(call as never)
const uuid = (n: number) => `0190a7c2-6f00-7000-8000-00000000000${n}`
const [first, second, third] = [1, 2, 3].map((n) => idFrom(taskId, uuid(n))) as [
  TaskId,
  TaskId,
  TaskId,
]
const [home, away] = [idFrom(projectId, uuid(7)), idFrom(projectId, uuid(8))]
const there = { projectId: away, parentId: null }
const left = { ...there, stageId: null }
const sent = () => server.mock.lastCall![1] as { body: object }
/** The server's answer to the next move: where the task had been, before which other. */
const from = (beforeId: TaskId | null) =>
  server.mockResolvedValueOnce({
    ...left,
    replaced: { projectId: home, parentId: null, beforeId },
  })
/** Moves it back, as a page would that thought it came from another place. */
const back = async (id: TaskId) => {
  server.mockResolvedValueOnce({})
  await moveTask(id, { projectId: away, parentId: first }, left)
  return sent().body
}
const at = { projectId: home, parentId: null, ifStill: left }

beforeEach(() => {
  space.team = idFrom(workspaceId, uuid(9))
})
afterEach(() => {
  space.team = null
})

it('of several moved, each goes back before the next one that is there', async () => {
  for (const [id, before] of [
    [first, second],
    [second, third],
  ] as const) {
    from(before)
    await moveTask(id, there)
  }
  // The second one is not back: somebody has moved it on.
  expect(await back(first)).toEqual({ ...at, beforeId: third })

  from(second)
  await moveTask(first, there)
  from(third)
  await moveTask(second, there)
  expect(await back(second)).toEqual({ ...at, beforeId: third })
  expect(await back(first)).toEqual({ ...at, beforeId: second })
})

it('the last one goes back last', async () => {
  from(null)
  await moveTask(third, there)
  expect(await back(third)).toEqual(at)
})

it('what a parent gets back is not taken for a change that was made to it before', async () => {
  server.mockResolvedValueOnce({ replaced: { status: 'in_progress' } })
  await patchTask(first, { status: 'todo' })
  const own = { status: 'todo', scheduledOn: '2026-10-22' } as const
  const body = { ...own, ifStill: { status: 'todo', scheduledOn: null } as const }
  server.mockResolvedValueOnce({})
  await giveOwnBack(first, body)
  expect(sent().body).toEqual(body)
})

/**
 * The stages are the server's to say: the page may not know one that another has set, or that one
 * is gone. Those steps are what gives them back later than the server does by itself.
 */
it('the stages that a move took are the ones of its answer', async () => {
  const [chosen, gone] = [4, 5].map((n) => idFrom(stageId, uuid(n)))
  const page = [{ id: first, body: { stageId: gone! } }]
  const was = { projectId: home, parentId: null, beforeId: null }
  const takes = async (replaced: object | undefined) => {
    server.mockResolvedValueOnce({ ...left, replaced })
    return stagesLost(await moveTask(first, there), page)
  }
  expect(await takes(was)).toEqual([])
  expect(await takes({ ...was, stages: [{ id: second, stageId: chosen }] })).toEqual([
    { id: second, body: { stageId: chosen } },
  ])
  // Sent again after its answer was lost, it finds the task where it had put it.
  expect(await takes({ ...was, projectId: away })).toEqual(page)
  space.team = null
  expect(await takes(undefined)).toEqual(page)
})
