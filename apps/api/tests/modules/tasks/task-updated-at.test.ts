import type { TaskResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject, createTask } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A page takes a read of a task as newer by when it was edited, so that never goes back: a request
 * that started first can be the last to write.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const NOON = new Date('2026-10-22T12:00:00Z')
const EARLIER = new Date('2026-10-22T11:59:00Z')

async function setup() {
  const clock = { now: NOON }
  const ctx = await setupWith(cleanups, undefined, { clock: () => clock.now })
  return { ctx, clock, project: await createProject(ctx) }
}

const patch = async (ctx: Harness, id: string, payload: object) => {
  const res = await ctx.app.inject({
    method: 'PATCH',
    url: `/api/v1/tasks/${id}`,
    headers: ctx.authed,
    payload,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json<TaskResponse>()
}

const read = async (ctx: Harness, id: string) =>
  (await ctx.app.inject({ url: `/api/v1/tasks/${id}`, headers: ctx.authed })).json<TaskResponse>()

const at = (task: { updatedAt: string }) => Date.parse(task.updatedAt)

describe('when a task was edited', () => {
  it('is later after each write, though the clock it was written by is behind', async () => {
    const { ctx, clock, project } = await setup()
    const id = await createTask(ctx, project, 'T')
    const made = await read(ctx, id)
    clock.now = EARLIER
    const noted = await patch(ctx, id, { notes: 'One' })
    expect(at(noted)).toBeGreaterThan(at(made))
    const named = await patch(ctx, id, { title: 'U' })
    expect(at(named)).toBeGreaterThan(at(noted))
    expect(await read(ctx, id)).toMatchObject({ updatedAt: named.updatedAt })
  })

  it('is later for a parent its child changes, and for what a move carries', async () => {
    const { ctx, clock, project } = await setup()
    const other = await createProject(ctx, 'Q')
    const parent = await createTask(ctx, project, 'Parent', undefined, {
      scheduledOn: '2026-10-22',
    })
    const planned = await read(ctx, parent)
    clock.now = EARLIER
    // Its planned day goes down to its first child.
    const child = await createTask(ctx, project, 'Child', parent)
    const emptied = await read(ctx, parent)
    expect(at(emptied)).toBeGreaterThan(at(planned))
    const born = await read(ctx, child)
    await patch(ctx, child, { status: 'done' })
    const settled = await read(ctx, parent)
    expect(settled.status).toBe('done')
    expect(at(settled)).toBeGreaterThan(at(emptied))
    const moved = await patch(ctx, parent, { projectId: other, parentId: null })
    expect(at(moved)).toBeGreaterThan(at(settled))
    const carried = await read(ctx, child)
    expect(carried.projectId).toBe(other)
    expect(at(carried)).toBeGreaterThan(at(born))
  })

  it('is latest on what is stored after forty rounds of writes at once', async () => {
    const { ctx, project } = await setup()
    const id = await createTask(ctx, project, 'T')
    for (let round = 0; round < 40; round++) {
      const answers = await Promise.all(
        ['a', 'b'].map((tab) => patch(ctx, id, { notes: `${tab}${round}` })),
      )
      const last = answers.reduce((a, b) => (at(b) > at(a) ? b : a))
      expect(at(answers[0]!)).not.toBe(at(answers[1]!))
      expect(await read(ctx, id)).toMatchObject({ notes: last.notes, updatedAt: last.updatedAt })
    }
  })
})
