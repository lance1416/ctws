import type { DayResponse, ProjectId, TaskId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject, createTask } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * One day's tasks, read from the change log: each task once, as that day left it, against how the
 * day found it. A later change does not rewrite a past day.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

/** An account in Shanghai on a clock the test moves. */
async function setup() {
  const clock = { now: new Date('2026-11-01T02:00:00Z') }
  const ctx = await setupWith(cleanups, 'me@example.com', {
    clock: () => clock.now,
    env: { sessionTtlDays: 400 },
    timezone: 'Asia/Shanghai',
  })
  const at = (instant: string) => (clock.now = new Date(instant))
  const project = await createProject(ctx, 'Atlas')
  return { ctx, at, project }
}

const send = async (ctx: Harness, method: 'POST' | 'PATCH' | 'PUT', url: string, body: object) => {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    payload: body,
  })
  expect(res.statusCode, res.body).toBeLessThan(300)
  return res.json()
}
const status = (ctx: Harness, id: TaskId, to: string) =>
  send(ctx, 'PATCH', `/tasks/${id}`, { status: to })
const task = (ctx: Harness, project: ProjectId, title: string, parent?: TaskId) =>
  createTask(ctx, project, title, parent)

async function day(ctx: Harness, date: string): Promise<DayResponse> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/tasks?view=day&day=${date}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json()
}

const titles = (list: { title: string }[]) => list.map((t) => t.title).sort()
const finished = (report: DayResponse) => titles(report.projects.flatMap((p) => p.finished))

describe('a day of tasks', () => {
  it('lists each task once, under what the day left it as', async () => {
    const { ctx, at, project } = await setup()
    const draw = await task(ctx, project, 'Draw')
    const compare = await task(ctx, project, 'Compare')
    const release = await task(ctx, project, 'Release')
    const drag = await task(ctx, project, 'Drag')
    const back = await task(ctx, project, 'Reopened')
    const there = await task(ctx, project, 'There and back')
    await status(ctx, compare, 'backlog')

    at('2026-11-04T01:00:00Z')
    await status(ctx, draw, 'in_progress')
    await status(ctx, compare, 'todo')
    await status(ctx, compare, 'in_progress')
    // Started and finished the same day: finished, and not also moved.
    await status(ctx, release, 'in_progress')
    await status(ctx, release, 'done')
    await status(ctx, drag, 'cancelled')
    // Ending as it began is not a change.
    await status(ctx, back, 'done')
    await status(ctx, back, 'todo')
    await status(ctx, there, 'in_progress')
    await status(ctx, there, 'todo')

    const report = await day(ctx, '2026-11-04')
    expect(finished(report)).toEqual(['Release'])
    expect(titles(report.dropped)).toEqual(['Drag'])
    expect(titles(report.moved)).toEqual(['Compare', 'Draw'])
    expect(report.moved.find((t) => t.title === 'Compare')).toMatchObject({
      status: 'in_progress',
      fromStatus: 'backlog',
      stage: null,
    })
  })

  it('is left as it was by what happens after it, and is the account’s day', async () => {
    const { ctx, at, project } = await setup()
    const draw = await task(ctx, project, 'Draw')
    // 23:30 on Nov 4 in Shanghai, and 00:30 on Nov 5.
    at('2026-11-04T15:30:00Z')
    await status(ctx, draw, 'in_progress')
    at('2026-11-04T16:30:00Z')
    await status(ctx, draw, 'done')

    const fourth = await day(ctx, '2026-11-04')
    expect(finished(fourth)).toEqual([])
    expect(fourth.moved).toMatchObject([
      { title: 'Draw', status: 'in_progress', fromStatus: 'todo' },
    ])
    const fifth = await day(ctx, '2026-11-05')
    expect(finished(fifth)).toEqual(['Draw'])
    expect(fifth.moved).toEqual([])
  })

  it('heads a parent its last subtask closed, and does not count it', async () => {
    const { ctx, at, project } = await setup()
    const redesign = await task(ctx, project, 'Redesign')
    const page = await task(ctx, project, 'Page', redesign)
    at('2026-11-04T01:00:00Z')
    await status(ctx, page, 'done')

    const [atlas] = (await day(ctx, '2026-11-04')).projects
    expect(titles(atlas!.finished)).toEqual(['Page'])
    expect(atlas!.finished[0]!.parent).toMatchObject({ title: 'Redesign' })
    expect(titles(atlas!.closedParents)).toEqual(['Redesign'])
  })

  it('shows a move between stages, but not the stage a task was made at', async () => {
    const { ctx, at, project } = await setup()
    const { stages } = await send(ctx, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: 'Onsite' }, { name: 'Offer' }],
    })
    const [onsite, offer] = stages as { id: string }[]
    const shopify = await task(ctx, project, 'Shopify')
    await send(ctx, 'PATCH', `/tasks/${shopify}`, { stageId: onsite!.id })
    at('2026-11-04T01:00:00Z')
    await send(ctx, 'PATCH', `/tasks/${shopify}`, { stageId: offer!.id })
    await send(ctx, 'POST', '/tasks', { projectId: project, title: 'New', stageId: onsite!.id })

    const report = await day(ctx, '2026-11-04')
    expect(report.moved).toMatchObject([
      {
        title: 'Shopify',
        status: 'todo',
        fromStatus: null,
        stage: { from: 'Onsite', to: 'Offer' },
      },
    ])
  })
})
