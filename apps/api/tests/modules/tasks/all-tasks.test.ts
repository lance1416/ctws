import type { AllTasksResponse, TaskId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject, createTask } from '../../helpers/builders'
import { appWithUser, type Harness, secondUser, web } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await appWithUser()
  cleanups.push(ctx.stop)
  return ctx
}

async function send(ctx: Harness, method: 'POST' | 'PATCH' | 'PUT', url: string, body?: object) {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: web(ctx),
    ...(body ? { payload: body } : {}),
  })
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300)
}

async function all(ctx: Harness, headers = ctx.authed) {
  const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/tasks?view=all', headers })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as AllTasksResponse
}

const titles = (body: AllTasksResponse) => body.tasks.map((t) => t.title)

describe('GET /tasks?view=all', () => {
  it('requires authentication', async () => {
    const ctx = await setup()
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/tasks?view=all',
      headers: { 'x-ctws-client': 'web' },
    })
    expect(res.statusCode).toBe(401)
  })

  it('lists the open tasks, with the closed ones above them, and counts the leaves', async () => {
    const ctx = await setup()
    const house = await createProject(ctx, 'House')
    const parent = await createTask(ctx, house, 'Kitchen')
    await createTask(ctx, house, 'Paint', parent)
    const done = await createTask(ctx, house, 'Measure', parent)
    await createTask(ctx, house, 'Tiles', parent, { status: 'backlog' })
    await createTask(ctx, house, 'Bins')
    const gone = await createTask(ctx, house, 'Old')
    await send(ctx, 'PATCH', `/tasks/${done}`, { status: 'done' })
    await send(ctx, 'PATCH', `/tasks/${gone}`, { status: 'cancelled' })

    const body = await all(ctx)
    // Flat, each task's siblings in their order.
    const under = (parentId: TaskId | null) =>
      body.tasks.filter((t) => t.projectId === house && t.parentId === parentId).map((t) => t.title)
    expect(under(null)).toEqual(['Kitchen', 'Bins'])
    expect(under(parent)).toEqual(['Paint', 'Tiles'])
    expect(body.tasks.filter((t) => t.projectId === house)).toHaveLength(4)
    expect(body.children).toEqual({ [parent]: { done: 1, counted: 2, backlog: 1 } })
    expect(body.total).toBe(3)
    expect(body.projects.find((p) => p.projectId === house)).toMatchObject({
      done: 1,
      cancelled: 1,
    })
  })

  it('keeps a finished task above an open one, and leaves archived projects out', async () => {
    const ctx = await setup()
    const house = await createProject(ctx, 'House')
    const archived = await createProject(ctx, 'Past')
    await createTask(ctx, archived, 'Never shown')
    const parent = await createTask(ctx, house, 'Closed above')
    await createTask(ctx, house, 'Still open', parent)
    await ctx.db.execute(sql`update tasks set status = 'cancelled' where id = ${parent}`)
    await ctx.db.execute(sql`update projects set archived_at = now() where id = ${archived}`)

    const body = await all(ctx)
    expect(titles(body).sort()).toEqual(['Closed above', 'Still open'])
    expect(body.projects.map((p) => p.projectId)).not.toContain(archived)
    expect(body.total).toBe(1)
  })

  it('says what each task waits on and the day of its reminder', async () => {
    const ctx = await setup()
    const house = await createProject(ctx, 'House')
    const first = await createTask(ctx, house, 'First')
    const second = await createTask(ctx, house, 'Second')
    await send(ctx, 'PUT', `/tasks/${second}/dependencies/${first}`)
    await send(ctx, 'PUT', `/reminders/task/${first}`, { onDay: '2027-03-02', why: null })

    const body = await all(ctx)
    expect(body.blockers[second]!.map((b) => b.id)).toEqual([first])
    expect(body.reminders).toEqual({ [first]: '2027-03-02' })
  })

  it('shows nothing of another account', async () => {
    const ctx = await setup()
    const house = await createProject(ctx, 'House')
    await createTask(ctx, house, 'Mine')
    const other = await secondUser(ctx)
    const body = await all(ctx, other.authed)
    expect([body.tasks, body.total]).toEqual([[], 0])
  })
})
