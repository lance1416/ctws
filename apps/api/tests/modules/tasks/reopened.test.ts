import type {
  DayResponse,
  ProjectId,
  ReviewResponse,
  TaskId,
  TaskStatus,
  WorkspaceId,
} from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { listProjectMovement } from '../../../src/modules/tasks/queries/movement'
import { createProject, createTask } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * A day or a week has a task as finished, or dropped, only if it left it so: reopened before the
 * end of it, it does not; reopened after, it still does. The wrap-up, the review, its list of
 * weeks and a project's count of this week all say the same.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

// Monday to Sunday, 19 to 25 October 2026, in UTC.
const MON = '2026-10-19'
const TUE = '2026-10-20'
const WED = '2026-10-21'
const SUN = '2026-10-25'
const NEXT_TUE = '2026-10-27'

async function setup() {
  let now = new Date(`${MON}T08:00:00Z`)
  const ctx = await setupWith(cleanups, undefined, { clock: () => now })
  const project = await createProject(ctx)
  const at = (day: string, time = '10:00:00') => {
    now = new Date(`${day}T${time}Z`)
  }
  const set = async (id: TaskId, status: TaskStatus) => {
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${id}`,
      headers: ctx.authed,
      payload: { status },
    })
    expect(res.statusCode, res.body).toBe(200)
  }
  const task = (title: string, parentId?: TaskId) => createTask(ctx, project, title, parentId)
  const made = (title: string, status: TaskStatus) =>
    createTask(ctx, project, title, undefined, { status })
  return { ctx, project, at, set, task, made, now: () => now }
}

const get = async <T>(ctx: Harness, query: string) =>
  (await ctx.app.inject({ url: `/api/v1/tasks?${query}`, headers: ctx.authed })).json<T>()

/** What a day's wrap-up has as finished and as dropped, by title and hour. */
async function day(ctx: Harness, on: string) {
  const report = await get<DayResponse>(ctx, `view=day&day=${on}`)
  const said = (e: { title: string; at: string }) => `${e.title} ${e.at.slice(11, 16)}`
  return {
    finished: report.projects.flatMap((p) => p.finished.map(said)),
    dropped: report.dropped.map(said),
    headings: report.projects.flatMap((p) => p.closedParents.map((e) => e.title)),
  }
}

/** The same of the week that starts on `from`, as the review and its list of weeks say it. */
async function week(ctx: Harness, from = MON, to = SUN) {
  const report = await get<ReviewResponse>(ctx, `view=review&from=${from}&to=${to}`)
  const said = (e: { title: string; at: string }) => `${e.title} ${e.at.slice(5, 16)}`
  const { weeks } = await get<{ weeks: { from: string; finished: number }[] }>(
    ctx,
    'view=review-weeks',
  )
  return {
    finished: report.projects.flatMap((p) => p.finished.map(said)),
    dropped: report.projects.flatMap((p) => p.dropped.map(said)),
    started: report.projects.flatMap((p) => p.started.map((e) => e.title)),
    headings: report.projects.flatMap((p) => p.closedParents.map((e) => e.title)),
    counted: weeks.find((w) => w.from === from)?.finished,
  }
}

/** The project's "closed this week", at the clock's now. */
async function thisWeek(t: Awaited<ReturnType<typeof setup>>) {
  const me = await t.ctx.app.inject({ url: '/api/v1/auth/me', headers: t.ctx.authed })
  const { workspaceId } = me.json<{ workspaceId: WorkspaceId }>()
  const rows = await listProjectMovement(t.ctx.db, workspaceId, 'UTC', t.now())
  return rows.find((r) => r.projectId === (t.project as ProjectId))!.doneThisWeek
}

describe('finished, then reopened', () => {
  it('stays on the day it was finished, and leaves the week it was reopened in', async () => {
    const t = await setup()
    const id = await t.task('Report')
    t.at(TUE)
    await t.set(id, 'done')
    expect([(await week(t.ctx)).finished, await thisWeek(t)]).toEqual([['Report 10-20T10:00'], 1])
    t.at(WED)
    await t.set(id, 'todo')
    expect((await day(t.ctx, TUE)).finished).toEqual(['Report 10:00'])
    expect((await day(t.ctx, WED)).finished).toEqual([])
    expect(await week(t.ctx)).toMatchObject({ finished: [], counted: 0 })
    expect(await thisWeek(t)).toBe(0)
  })

  it('stays in an earlier week when reopened in a later one', async () => {
    const t = await setup()
    const id = await t.task('Report')
    t.at(TUE)
    await t.set(id, 'done')
    t.at(NEXT_TUE)
    await t.set(id, 'todo')
    expect(await week(t.ctx)).toMatchObject({ finished: ['Report 10-20T10:00'], counted: 1 })
    expect(await thisWeek(t)).toBe(0)
  })

  it('is one in the week when finished again in it, at the last time', async () => {
    const t = await setup()
    const id = await t.task('Report')
    t.at(TUE)
    await t.set(id, 'done')
    t.at(WED)
    await t.set(id, 'todo')
    t.at(WED, '15:00:00')
    await t.set(id, 'done')
    expect(await week(t.ctx)).toMatchObject({ finished: ['Report 10-21T15:00'], counted: 1 })
    expect((await day(t.ctx, TUE)).finished).toEqual(['Report 10:00'])
    expect((await day(t.ctx, WED)).finished).toEqual(['Report 15:00'])
    expect(await thisWeek(t)).toBe(1)
  })

  it('is finished on a day it was reopened and finished again', async () => {
    const t = await setup()
    const id = await t.task('Report')
    t.at(TUE)
    await t.set(id, 'done')
    t.at(WED)
    await t.set(id, 'todo')
    t.at(WED, '11:00:00')
    await t.set(id, 'done')
    expect((await day(t.ctx, WED)).finished).toEqual(['Report 11:00'])
  })

  it('takes its parent’s heading out of the week too', async () => {
    const t = await setup()
    const parent = await t.task('Launch')
    const child = await t.task('Copy', parent)
    t.at(TUE)
    await t.set(child, 'done')
    expect((await week(t.ctx)).headings).toEqual(['Launch'])
    t.at(WED)
    await t.set(child, 'todo')
    expect((await week(t.ctx)).headings).toEqual([])
    expect((await day(t.ctx, TUE)).headings).toEqual(['Launch'])
  })

  it('leaves what was started as started', async () => {
    const t = await setup()
    const id = await t.task('Report')
    t.at(TUE)
    await t.set(id, 'in_progress')
    t.at(TUE, '12:00:00')
    await t.set(id, 'done')
    t.at(WED)
    await t.set(id, 'todo')
    expect(await week(t.ctx)).toMatchObject({ started: ['Report'], finished: [] })
  })
})

describe('dropped, then taken back', () => {
  it('stays on its day and leaves its week', async () => {
    const t = await setup()
    const id = await t.task('Idea')
    t.at(TUE)
    await t.set(id, 'cancelled')
    expect((await week(t.ctx)).dropped).toEqual(['Idea 10-20T10:00'])
    t.at(WED)
    await t.set(id, 'todo')
    expect((await day(t.ctx, TUE)).dropped).toEqual(['Idea 10:00'])
    expect((await day(t.ctx, WED)).dropped).toEqual([])
    expect((await week(t.ctx)).dropped).toEqual([])
  })
})

describe('made already done, or already dropped', () => {
  it('is finished on the day it was made', async () => {
    const t = await setup()
    t.at(TUE)
    await t.made('Minutes', 'done')
    expect((await day(t.ctx, TUE)).finished).toEqual(['Minutes 10:00'])
    expect(await week(t.ctx)).toMatchObject({ finished: ['Minutes 10-20T10:00'], counted: 1 })
    expect(await thisWeek(t)).toBe(1)
  })

  it('is dropped on the day it was made', async () => {
    const t = await setup()
    t.at(TUE)
    await t.made('Idea', 'cancelled')
    expect(await day(t.ctx, TUE)).toMatchObject({ dropped: ['Idea 10:00'], finished: [] })
    expect(await week(t.ctx)).toMatchObject({ dropped: ['Idea 10-20T10:00'], counted: 0 })
    expect(await thisWeek(t)).toBe(0)
  })

  it('does not count in a period that reopened it, and still does on its day', async () => {
    const t = await setup()
    t.at(TUE)
    const done = await t.made('Minutes', 'done')
    const dropped = await t.made('Idea', 'cancelled')
    t.at(WED)
    await t.set(done, 'todo')
    await t.set(dropped, 'todo')
    expect((await day(t.ctx, TUE)).finished).toEqual(['Minutes 10:00'])
    expect((await day(t.ctx, TUE)).dropped).toEqual(['Idea 10:00'])
    expect(await week(t.ctx)).toMatchObject({ finished: [], dropped: [], counted: 0 })
    expect(await thisWeek(t)).toBe(0)
  })

  it('is only moved on the day it was made and reopened', async () => {
    const t = await setup()
    t.at(TUE)
    const id = await t.made('Minutes', 'done')
    t.at(TUE, '12:00:00')
    await t.set(id, 'in_progress')
    const report = await get<DayResponse>(t.ctx, `view=day&day=${TUE}`)
    expect(report.projects).toEqual([])
    expect(report.moved).toMatchObject([
      { title: 'Minutes', fromStatus: 'done', status: 'in_progress' },
    ])
  })

  it('keeps its day when reopened and finished again by mistake later', async () => {
    const t = await setup()
    t.at(TUE)
    const id = await t.made('Minutes', 'done')
    t.at(NEXT_TUE)
    await t.set(id, 'todo')
    t.at(NEXT_TUE, '10:00:20')
    await t.set(id, 'done')
    expect(await week(t.ctx, '2026-10-26', '2026-11-01')).toMatchObject({ finished: [] })
    expect(await week(t.ctx)).toMatchObject({ finished: ['Minutes 10-20T10:00'], counted: 1 })
  })

  it('is not what the next of a repeating task is', async () => {
    const t = await setup()
    t.at(TUE)
    const id = await createTask(t.ctx, t.project, 'Water', undefined, {
      scheduledOn: TUE,
      repeat: { kind: 'rule', rule: 'FREQ=DAILY' },
    })
    await t.set(id, 'done')
    expect((await day(t.ctx, TUE)).finished).toEqual(['Water 10:00'])
    expect(await week(t.ctx)).toMatchObject({ finished: ['Water 10-20T10:00'], counted: 1 })
    expect(await thisWeek(t)).toBe(1)
  })
})

describe('a change taken back at once, over midnight', () => {
  it('is in neither day, nor any count', async () => {
    const t = await setup()
    const id = await t.task('Slip')
    t.at(TUE, '23:59:50')
    await t.set(id, 'done')
    t.at(WED, '00:00:20')
    await t.set(id, 'todo')
    expect((await day(t.ctx, TUE)).finished).toEqual([])
    expect((await week(t.ctx)).finished).toEqual([])
  })

  it('does not count as this week’s what was reopened and finished again by mistake', async () => {
    const t = await setup()
    const id = await t.task('Old')
    t.at(TUE)
    await t.set(id, 'done')
    t.at(NEXT_TUE)
    await t.set(id, 'todo')
    t.at(NEXT_TUE, '10:00:20')
    await t.set(id, 'done')
    expect(await week(t.ctx, '2026-10-26', '2026-11-01')).toMatchObject({ finished: [] })
    expect(await thisWeek(t)).toBe(0)
  })
})
