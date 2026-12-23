import type { ProjectId, TaskId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { workspaces } from '../../../src/shell/auth/tables'
import { migrationReports } from '../../../src/shell/migration/tables'
import { createProject, createTask } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * "Planned and not touched" of a day that is over is what the change log says of the plan and the
 * status as that day ended: what happens later does not rewrite it.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

/** An account in Kiritimati, fourteen hours ahead of UTC, on a clock the test moves. */
async function setup() {
  const clock = { now: new Date('2026-11-01T02:00:00Z') }
  const ctx = await setupWith(cleanups, 'me@example.com', {
    clock: () => clock.now,
    env: { sessionTtlDays: 400 },
    timezone: 'Pacific/Kiritimati',
  })
  const at = (instant: string) => (clock.now = new Date(instant))
  const project = await createProject(ctx, 'Atlas')
  return { ctx, at, project }
}

const patch = async (ctx: Harness, id: TaskId, body: object) => {
  const res = await ctx.app.inject({
    method: 'PATCH',
    url: `/api/v1/tasks/${id}`,
    headers: ctx.authed,
    payload: body,
  })
  expect(res.statusCode, res.body).toBeLessThan(300)
}

const planned = (ctx: Harness, project: ProjectId, title: string, day: string, parent?: TaskId) =>
  createTask(ctx, project, title, parent, { scheduledOn: day })

async function untouched(ctx: Harness, day: string): Promise<string[]> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/tasks?view=untouched-plan&day=${day}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json<{ tasks: { title: string }[] }>().tasks.map((t) => t.title)
}

describe('planned and not touched, on a day that is over', () => {
  it('keeps what was moved, finished or taken off the plan afterwards', async () => {
    const { ctx, at, project } = await setup()
    const moved = await planned(ctx, project, 'Moved', '2026-11-04')
    const finished = await planned(ctx, project, 'Finished', '2026-11-04')
    const unplanned = await planned(ctx, project, 'Unplanned', '2026-11-04')
    const dropped = await planned(ctx, project, 'Dropped', '2026-11-04')

    at('2026-11-05T01:00:00Z')
    await patch(ctx, moved, { scheduledOn: '2026-11-09' })
    await patch(ctx, moved, { scheduledOn: '2026-11-12' })
    await patch(ctx, finished, { status: 'done' })
    await patch(ctx, unplanned, { scheduledOn: null })
    await patch(ctx, dropped, { status: 'cancelled' })

    expect(await untouched(ctx, '2026-11-04')).toEqual([
      'Moved',
      'Finished',
      'Unplanned',
      'Dropped',
    ])
  })

  it('leaves out what was made, or planned for it, only afterwards', async () => {
    const { ctx, at, project } = await setup()
    const lateRecord = await createTask(ctx, project, 'Planned afterwards')

    at('2026-11-05T01:00:00Z')
    await planned(ctx, project, 'Made afterwards', '2026-11-04')
    await patch(ctx, lateRecord, { scheduledOn: '2026-11-04' })

    expect(await untouched(ctx, '2026-11-04')).toEqual([])
  })

  it('takes a task for the leaf or the parent it was then', async () => {
    const { ctx, at, project } = await setup()
    await planned(ctx, project, 'Leaf then', '2026-11-04')
    const parent = await createTask(ctx, project, 'Parent then')
    const child = await createTask(ctx, project, 'Child', parent)
    const [leaf] = await ctx.db
      .execute(sql`select id from tasks where title = 'Leaf then'`)
      .then((r) => r.rows as { id: TaskId }[])

    at('2026-11-05T01:00:00Z')
    // The plan of a leaf that gets a subtask moves down to it.
    await createTask(ctx, project, 'New subtask', leaf!.id)
    await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/tasks/${child}`,
      headers: ctx.authed,
    })

    expect(await untouched(ctx, '2026-11-04')).toEqual(['Leaf then'])
  })

  it('takes a change and its Undo that day for nothing done', async () => {
    const { ctx, at, project } = await setup()
    const id = await planned(ctx, project, 'Ticked by mistake', '2026-11-04')
    at('2026-11-04T01:00:00Z')
    await patch(ctx, id, { status: 'done' })
    at('2026-11-04T01:00:05Z')
    await patch(ctx, id, { status: 'todo' })
    expect(await untouched(ctx, '2026-11-04')).toEqual(['Ticked by mistake'])
  })

  it('ends the day at the account’s midnight', async () => {
    const { ctx, at, project } = await setup()
    const before = await planned(ctx, project, 'Moved before midnight', '2026-11-04')
    const after = await planned(ctx, project, 'Moved after midnight', '2026-11-04')

    // 23:30 on the 4th, and 00:30 on the 5th, in Kiritimati.
    at('2026-11-04T09:30:00Z')
    await patch(ctx, before, { scheduledOn: '2026-11-09' })
    at('2026-11-04T10:30:00Z')
    await patch(ctx, after, { scheduledOn: '2026-11-09' })

    expect(await untouched(ctx, '2026-11-04')).toEqual(['Moved after midnight'])
  })
})

describe('a day from before the upgrade that moved plans down to subtasks', () => {
  it('lists only the plans that the change log or the task’s place can prove', async () => {
    const { ctx, at, project } = await setup()
    const parent = await createTask(ctx, project, 'Parent')
    const handed = await createTask(ctx, project, 'Handed down', parent)
    await createTask(ctx, project, 'Its own day', parent, { scheduledOn: '2026-11-02' })
    const logged = await createTask(ctx, project, 'In the log', parent)
    await patch(ctx, logged, { scheduledOn: '2026-11-04' })
    await planned(ctx, project, 'No parent', '2026-11-04')

    // The upgrade wrote the parent's day to the subtask that had none, and logged no change.
    at('2026-11-20T00:00:00Z')
    await ctx.db.execute(sql`update tasks set scheduled_on = '2026-11-04' where id = ${handed}`)
    const [workspace] = await ctx.db.select().from(workspaces)
    await ctx.db.insert(migrationReports).values({
      workspaceId: workspace!.id,
      ranAt: new Date('2026-11-20T00:00:00Z'),
      backupRef: 'backup',
      backupBytes: '1',
      counts: { before: {}, after: {}, moved: {} },
      items: [
        {
          key: `planned:${parent}`,
          section: 'plannedDatesMoved',
          type: 'task',
          id: parent,
          title: 'Parent',
          was: '2026-11-04',
          now: 'Moved down to Handed down',
          why: 'A task with subtasks is planned by its subtasks',
          attention: false,
          checked: false,
        },
      ],
    })

    expect((await untouched(ctx, '2026-11-04')).sort()).toEqual(['In the log', 'No parent'])
    expect(await untouched(ctx, '2026-11-02')).toEqual(['Its own day'])

    // A day that ended after the upgrade is read as it stood.
    await ctx.db.update(migrationReports).set({ ranAt: new Date('2026-11-02T00:00:00Z') })
    expect((await untouched(ctx, '2026-11-04')).sort()).toEqual([
      'Handed down',
      'In the log',
      'No parent',
    ])
  })
})
