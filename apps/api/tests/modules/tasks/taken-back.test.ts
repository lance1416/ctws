import type { StageResponse, TaskId, TaskResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject, createTask } from '../../helpers/builders'
import { eventsOf, setupWith } from '../../helpers/harness'

/**
 * An Undo gives back when a task was completed and when it reached its stage, and the stages a
 * move to another project took, as if the change had not happened. Later, the same change is a
 * change of its own.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

const T0 = '2026-10-01T09:00:00.000Z'
async function setup() {
  let now = new Date(T0)
  const ctx = await setupWith(cleanups, undefined, { clock: () => now })
  const send = async (method: 'GET' | 'PATCH' | 'PUT', url: string, payload?: object) => {
    const res = await ctx.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: ctx.authed,
      ...(payload ? { payload } : {}),
    })
    expect(res.statusCode, res.body).toBe(200)
    return res.json() as unknown
  }
  const projectId = await createProject(ctx, 'From')
  const { stages } = (await send('PUT', `/projects/${projectId}/stages`, {
    stages: [{ name: 'Applied' }, { name: 'Onsite' }],
  })) as { stages: StageResponse[] }
  return {
    ctx,
    projectId,
    stages,
    at: (iso: string) => (now = new Date(iso)),
    later: (seconds: number) => (now = new Date(now.getTime() + seconds * 1000)),
    patch: (id: TaskId, body: object) => send('PATCH', `/tasks/${id}`, body),
    read: async (id: TaskId) => (await send('GET', `/tasks/${id}`)) as TaskResponse,
  }
}
const DAY = '2026-10-09T09:00:00.000Z'

describe('a change taken back', () => {
  it('leaves when the task was completed as it was, its parent too', async () => {
    const t = await setup()
    const parent = await createTask(t.ctx, t.projectId, 'parent')
    const a = await createTask(t.ctx, t.projectId, 'a', parent)
    const b = await createTask(t.ctx, t.projectId, 'b', parent)
    for (const id of [a, b]) await t.patch(id, { status: 'done' })

    t.at(DAY)
    for (const id of [a, b]) {
      await t.patch(id, { status: 'todo' })
      t.later(1)
    }
    expect((await t.read(parent)).completedAt).toBeNull()
    // Near the end of the minute, one after the other.
    t.later(56)
    for (const id of [b, a]) {
      await t.patch(id, { status: 'done' })
      t.later(4)
    }
    for (const id of [a, b, parent]) expect((await t.read(id)).completedAt).toBe(T0)

    // Taken back again, and again: still when it was done.
    await t.patch(a, { status: 'todo' })
    await t.patch(a, { status: 'done' })
    expect((await t.read(a)).completedAt).toBe(T0)
  })

  it('later than that is done then', async () => {
    const t = await setup()
    const a = await createTask(t.ctx, t.projectId, 'a')
    await t.patch(a, { status: 'done' })
    t.at(DAY)
    await t.patch(a, { status: 'todo' })
    t.later(120)
    await t.patch(a, { status: 'done' })
    expect((await t.read(a)).completedAt).toBe('2026-10-09T09:02:00.000Z')
  })

  it('leaves since when it stands at its stage as it was, unless it is much later', async () => {
    const t = await setup()
    const [applied, onsite] = t.stages
    const a = await createTask(t.ctx, t.projectId, 'a')
    await t.patch(a, { stageId: applied!.id })
    t.at(DAY)
    await t.patch(a, { stageId: onsite!.id })
    expect((await t.read(a)).stageSince).toBe(DAY)
    t.later(5)
    await t.patch(a, { stageId: applied!.id })
    expect((await t.read(a)).stageSince).toBe(T0)
    await t.patch(a, { stageId: null })
    t.later(5)
    await t.patch(a, { stageId: applied!.id })
    expect((await t.read(a)).stageSince).toBe(T0)

    await t.patch(a, { stageId: onsite!.id })
    t.later(120)
    await t.patch(a, { stageId: applied!.id })
    expect((await t.read(a)).stageSince).toBe('2026-10-09T09:02:10.000Z')
  })
})

describe('a move to another project taken back', () => {
  const moved = async () => {
    const t = await setup()
    const [applied, onsite] = t.stages
    const root = await createTask(t.ctx, t.projectId, 'root')
    const kid = await createTask(t.ctx, t.projectId, 'kid', root)
    const deep = await createTask(t.ctx, t.projectId, 'deep', kid)
    await t.patch(root, { stageId: applied!.id })
    await t.patch(deep, { stageId: onsite!.id })
    const other = await createProject(t.ctx, 'To')
    t.at(DAY)
    await t.patch(root, { projectId: other, parentId: null })
    const stands = async () =>
      Promise.all(
        [root, kid, deep].map(async (id) => {
          const { stageId, stageSince } = await t.read(id)
          return [stageId, stageSince]
        }),
      )
    expect(await stands()).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ])
    const back = () => t.patch(root, { projectId: t.projectId, parentId: null })
    return { ...t, root, other, applied: applied!, onsite: onsite!, stands, back }
  }

  it('gives every task under it its stage, since when it had it', async () => {
    const t = await moved()
    t.later(5)
    expect(await t.back()).toMatchObject({ stageId: t.applied.id, stageSince: T0 })
    expect(await t.stands()).toEqual([
      [t.applied.id, T0],
      [null, null],
      [t.onsite.id, T0],
    ])
    // Neither the move nor its Undo is in the history, and moving away once more still knows them.
    expect((await eventsOf(t.ctx, t.root)).map((e) => e.type)).not.toContain('moved')
    await t.patch(t.root, { projectId: t.other, parentId: null })
    t.later(5)
    await t.back()
    expect((await t.stands()).map(([, since]) => since)).toEqual([T0, null, T0])
  })

  it('leaves them out when it is much later', async () => {
    const t = await moved()
    t.later(120)
    await t.back()
    expect((await t.stands()).map(([stage]) => stage)).toEqual([null, null, null])
  })

  it('leaves them out when the move was logged without them', async () => {
    const t = await moved()
    await t.ctx.db.execute(sql`update events set payload = payload - 'stages' where type = 'moved'`)
    await t.back()
    expect((await t.stands()).map(([stage]) => stage)).toEqual([null, null, null])
  })
})
