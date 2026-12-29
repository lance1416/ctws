import type { RelationsResponse, ResourceResponse, TaskId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson, createProject, createTask } from '../../helpers/builders'
import { setupWith, tasksOf, type Harness } from '../../helpers/harness'

/**
 * A repeating task: done or cancelled, its next one is made there and then, with its days moved
 * by the rule; a repeat is a leaf's, and needs a day to count from.
 */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

/** An account in Shanghai whose clock stands at `at`. */
const setup = (at: string) =>
  setupWith(cleanups, 'me@example.com', {
    clock: () => new Date(at),
    timezone: 'Asia/Shanghai',
  })

const patch = (ctx: Harness, id: TaskId, payload: object) =>
  ctx.app.inject({ method: 'PATCH', url: `/api/v1/tasks/${id}`, headers: ctx.authed, payload })

const read = async (ctx: Harness, id: string) =>
  (await ctx.app.inject({ method: 'GET', url: `/api/v1/tasks/${id}`, headers: ctx.authed })).json()

const MONTHLY_1ST = { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=1' } as const

describe('done, a repeating task comes round', () => {
  it('pays the rent again on the 1st of the next month, as a new task to do', async () => {
    // Nov 1, 10:00 in Shanghai.
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
      notes: 'The usual account',
    })
    const done = await patch(ctx, rent, { status: 'done' })
    expect(done.statusCode, done.body).toBe(200)
    const { nextId } = done.json()
    expect(nextId).toEqual(expect.any(String))
    expect(await read(ctx, nextId)).toMatchObject({
      title: 'Pay rent',
      notes: 'The usual account',
      projectId: p,
      status: 'todo',
      scheduledOn: '2026-12-01',
      repeat: MONTHLY_1ST,
      nextId: null,
    })
    // Next to it among its siblings, the done one kept where it was.
    expect((await tasksOf(ctx, p)).map((t) => t.id)).toEqual([rent, nextId])
  })

  it('comes round when made already done or dropped, as when marked so at once', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    for (const status of ['done', 'cancelled'] as const) {
      const made = await createTask(ctx, p, `Rent ${status}`, undefined, {
        scheduledOn: '2026-11-01',
        repeat: MONTHLY_1ST,
        status,
      })
      const { nextId } = await read(ctx, made)
      expect(nextId, status).toEqual(expect.any(String))
      expect(await read(ctx, nextId), status).toMatchObject({
        title: `Rent ${status}`,
        status: 'todo',
        scheduledOn: '2026-12-01',
        nextId: null,
      })
      // Opened again, the next one goes, as of one marked so later.
      await patch(ctx, made, { status: 'todo' })
      expect((await read(ctx, made)).nextId, status).toBeNull()
    }
    expect((await tasksOf(ctx, p)).length).toBe(2)
  })

  it('answers the making with the next one it made', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const projectId = await createProject(ctx)
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: ctx.authed,
      payload: {
        projectId,
        title: 'Pay rent',
        status: 'done',
        scheduledOn: '2026-11-01',
        repeat: MONTHLY_1ST,
      },
    })
    expect(res.statusCode, res.body).toBe(201)
    expect(res.json().nextId).toEqual(expect.any(String))
  })

  it('counts a while after done from the day it was done', async () => {
    // Done Nov 9, three days late: the next is Nov 12.
    const ctx = await setup('2026-11-09T02:00:00Z')
    const p = await createProject(ctx)
    const water = await createTask(ctx, p, 'Water the plants', undefined, {
      scheduledOn: '2026-11-04',
      repeat: { kind: 'after', every: 3, unit: 'day' },
    })
    const { nextId } = (await patch(ctx, water, { status: 'done' })).json()
    expect(await read(ctx, nextId)).toMatchObject({ scheduledOn: '2026-11-12' })
  })

  it('skips the weeks that went by: next Monday from today', async () => {
    // Planned Monday Oct 19, done Wednesday Nov 4.
    const ctx = await setup('2026-11-04T02:00:00Z')
    const p = await createProject(ctx)
    const report = await createTask(ctx, p, 'Weekly report', undefined, {
      scheduledOn: '2026-10-19',
      repeat: { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=MO' },
    })
    const { nextId } = (await patch(ctx, report, { status: 'done' })).json()
    expect(await read(ctx, nextId)).toMatchObject({ scheduledOn: '2026-11-09' })
  })

  it('moves the plan and the deadline together, the deadline at its own time of day', async () => {
    const ctx = await setup('2026-11-10T02:00:00Z')
    const p = await createProject(ctx)
    const task = await createTask(ctx, p, 'Invoice', undefined, {
      scheduledOn: '2026-11-10',
      // Nov 13, 16:00 in Shanghai.
      dueAt: '2026-11-13T08:00:00.000Z',
      repeat: { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=10' },
    })
    const { nextId } = (await patch(ctx, task, { status: 'done' })).json()
    expect(await read(ctx, nextId)).toMatchObject({
      scheduledOn: '2026-12-10',
      dueAt: '2026-12-13T08:00:00.000Z',
    })
  })

  it('follows the deadline when there is no plan', async () => {
    const ctx = await setup('2026-11-02T02:00:00Z')
    const p = await createProject(ctx)
    const task = await createTask(ctx, p, 'Timesheet', undefined, {
      // Friday Nov 6, 17:00 in Shanghai.
      dueAt: '2026-11-06T09:00:00.000Z',
      repeat: { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=FR' },
    })
    const { nextId } = (await patch(ctx, task, { status: 'done' })).json()
    expect(await read(ctx, nextId)).toMatchObject({
      scheduledOn: null,
      dueAt: '2026-11-13T09:00:00.000Z',
    })
  })

  it('comes round when cancelled too', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    expect((await patch(ctx, rent, { status: 'cancelled' })).json().nextId).toEqual(
      expect.any(String),
    )
  })

  it('stops at the end day of its rule', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=1;UNTIL=20261130' },
    })
    expect((await patch(ctx, rent, { status: 'done' })).json().nextId).toBeNull()
  })

  it('stops repeating when its repeat is taken off, and this one stays as it is', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    expect((await patch(ctx, rent, { repeat: null })).json()).toMatchObject({
      repeat: null,
      scheduledOn: '2026-11-01',
    })
    expect((await patch(ctx, rent, { status: 'done' })).json().nextId).toBeNull()
  })
})

describe('only a leaf with a day repeats', () => {
  it('refuses a repeat on a parent', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const parent = await createTask(ctx, p, 'Move house')
    await createTask(ctx, p, 'Pack', parent)
    const res = await patch(ctx, parent, { repeat: MONTHLY_1ST, dueAt: '2026-11-30T00:00:00Z' })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ type: 'urn:ctws:problem:repeat-on-parent' })
  })

  it('refuses a subtask under a repeating task, made there or moved there', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    const made = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: ctx.authed,
      payload: { projectId: p, parentId: rent, title: 'Find the account' },
    })
    expect(made.statusCode).toBe(422)
    expect(made.json()).toMatchObject({ type: 'urn:ctws:problem:repeat-takes-no-children' })

    const other = await createTask(ctx, p, 'Find the account')
    const moved = await patch(ctx, other, { projectId: p, parentId: rent })
    expect(moved.statusCode).toBe(422)
    expect(moved.json()).toMatchObject({ type: 'urn:ctws:problem:repeat-takes-no-children' })
  })

  it('refuses a repeat with no day to count from, and taking away its last day', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const made = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: ctx.authed,
      payload: { projectId: p, title: 'Someday', repeat: MONTHLY_1ST },
    })
    expect(made.statusCode).toBe(422)
    expect(made.json()).toMatchObject({ type: 'urn:ctws:problem:repeat-needs-a-date' })

    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    expect((await patch(ctx, rent, { scheduledOn: null })).statusCode).toBe(422)
    expect((await patch(ctx, rent, { scheduledOn: null, repeat: null })).statusCode).toBe(200)
  })

  it('refuses a rule outside the subset, saying why', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: ctx.authed,
      payload: {
        projectId: p,
        title: 'Stand up',
        scheduledOn: '2026-11-02',
        repeat: { kind: 'rule', rule: 'FREQ=DAILY;BYHOUR=9' },
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('BYHOUR')
  })
})

describe('deleting one of them', () => {
  const remove = (ctx: Harness, id: TaskId, series?: string) =>
    ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/tasks/${id}${series ? `?series=${series}` : ''}`,
      headers: ctx.authed,
    })

  it('skips it and keeps the series going with series=keep', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    expect((await remove(ctx, rent, 'keep')).statusCode).toBe(204)
    const left = await tasksOf(ctx, p)
    expect(left).toHaveLength(1)
    expect(await read(ctx, left[0]!.id)).toMatchObject({
      scheduledOn: '2026-12-01',
      status: 'todo',
    })
  })

  it('ends the series with series=stop, and without saying', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    for (const series of ['stop', undefined]) {
      const rent = await createTask(ctx, p, 'Pay rent', undefined, {
        scheduledOn: '2026-11-01',
        repeat: MONTHLY_1ST,
      })
      expect((await remove(ctx, rent, series)).statusCode).toBe(204)
    }
    expect(await tasksOf(ctx, p)).toHaveLength(0)
  })

  it('makes no second next for one already done', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    await patch(ctx, rent, { status: 'done' })
    await remove(ctx, rent, 'keep')
    expect(await tasksOf(ctx, p)).toHaveLength(1)
  })
})

describe('the rules Product settled', () => {
  it('does not bring a weekly one back on the day it was done', async () => {
    // Monday Nov 9, Shanghai: a Monday report done on the Monday comes next on the Monday after.
    const ctx = await setup('2026-11-09T02:00:00Z')
    const p = await createProject(ctx)
    const report = await createTask(ctx, p, 'Weekly report', undefined, {
      scheduledOn: '2026-11-02',
      repeat: { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=MO' },
    })
    const { nextId } = (await patch(ctx, report, { status: 'done' })).json()
    expect(await read(ctx, nextId)).toMatchObject({ scheduledOn: '2026-11-16' })
  })

  it("puts the 31st on a shorter month's last day, and goes back to the 31st after", async () => {
    const ctx = await setup('2026-01-31T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Statement', undefined, {
      scheduledOn: '2026-01-31',
      repeat: { kind: 'rule', rule: 'FREQ=MONTHLY' },
    })
    const feb = await read(ctx, (await patch(ctx, rent, { status: 'done' })).json().nextId)
    expect(feb).toMatchObject({
      scheduledOn: '2026-02-28',
      repeat: { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=31' },
    })
    // Done on its day in February, the next one is back on the 31st.
    const marClock = await setup('2026-02-28T02:00:00Z')
    const q = await createProject(marClock)
    const again = await createTask(marClock, q, 'Statement', undefined, {
      scheduledOn: '2026-02-28',
      repeat: { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=31' },
    })
    const mar = await read(
      marClock,
      (await patch(marClock, again, { status: 'done' })).json().nextId,
    )
    expect(mar).toMatchObject({ scheduledOn: '2026-03-31' })
  })

  it('takes back the next one when opened again, if nobody has touched it', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    const next = (await patch(ctx, rent, { status: 'done' })).json().nextId
    const reopened = await patch(ctx, rent, { status: 'todo' })
    expect(reopened.json()).toMatchObject({ status: 'todo', nextId: null })
    expect((await tasksOf(ctx, p)).map((t) => t.id)).toEqual([rent])
    expect(
      (await ctx.app.inject({ method: 'GET', url: `/api/v1/tasks/${next}`, headers: ctx.authed }))
        .statusCode,
    ).toBe(404)
    // Done again, a fresh next is made.
    expect((await patch(ctx, rent, { status: 'done' })).json().nextId).toEqual(expect.any(String))
  })

  it('keeps the next one when it has been worked on, and still makes no second', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    const next = (await patch(ctx, rent, { status: 'done' })).json().nextId
    await patch(ctx, next, { status: 'in_progress' })
    expect((await patch(ctx, rent, { status: 'todo' })).json()).toMatchObject({ nextId: next })
    expect((await patch(ctx, rent, { status: 'done' })).json().nextId).toBe(next)
    expect(await tasksOf(ctx, p)).toHaveLength(2)
  })
})

describe('opened again', () => {
  it.each([
    [
      'was given a reminder',
      'PUT',
      (id: string) => `/api/v1/reminders/task/${id}`,
      { onDay: '2026-11-20' },
    ],
    [
      'repeats another way now',
      'PATCH',
      (id: string) => `/api/v1/tasks/${id}`,
      { repeat: { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=TU' } },
    ],
  ] as const)('keeps a next one that %s', async (_, method, url, payload) => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
    })
    const { nextId } = (await patch(ctx, rent, { status: 'done' })).json()
    const changed = await ctx.app.inject({ method, url: url(nextId), headers: ctx.authed, payload })
    expect(changed.statusCode, changed.body).toBeLessThan(300)
    expect((await patch(ctx, rent, { status: 'todo' })).json()).toMatchObject({ nextId })
    expect(await tasksOf(ctx, p)).toHaveLength(2)
  })

  it('takes back an untouched next one whose notes mention somebody', async () => {
    const ctx = await setup('2026-11-01T02:00:00Z')
    const p = await createProject(ctx)
    const rent = await createTask(ctx, p, 'Pay rent', undefined, {
      scheduledOn: '2026-11-01',
      repeat: MONTHLY_1ST,
      // What the mention logs on the next one as it is made is not somebody working on it.
      notes: 'Ask [@Bo](ctws://person/00000000-0000-4000-8000-000000000001) first.',
    })
    const { nextId } = (await patch(ctx, rent, { status: 'done' })).json()
    expect((await patch(ctx, rent, { status: 'todo' })).json()).toMatchObject({ nextId: null })
    expect((await tasksOf(ctx, p)).map((t) => t.id)).toEqual([rent])
    expect(nextId).toEqual(expect.any(String))
  })
})

describe('the next one keeps what was linked and attached by hand', () => {
  const send = async (ctx: Harness, method: 'POST' | 'DELETE', url: string, payload?: object) => {
    const res = await ctx.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: ctx.authed,
      ...(payload ? { payload } : {}),
    })
    expect(res.statusCode, res.body).toBeLessThan(300)
    return res
  }
  const get = async <T>(ctx: Harness, url: string) =>
    (await ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: ctx.authed })).json() as T

  /** What a task has: its links as they are listed, and its resources in order. */
  const kept = async (ctx: Harness, id: string) => {
    const { groups } = await get<RelationsResponse>(ctx, `/relations?type=task&id=${id}`)
    const { resources } = await get<{ resources: ResourceResponse[] }>(
      ctx,
      `/resources?type=task&id=${id}`,
    )
    return {
      // Listed newest first: the time each was made is what keeps their order.
      links: groups
        .flatMap((g) => g.items.map((i) => [i.id, i.origin, i.note, i.createdAt].join(' | ')))
        .sort(),
      resources: resources.map((r) => [r.url, r.name]),
    }
  }
  const rowsOfTask = async (ctx: Harness, id: string) => {
    const r = await ctx.db.execute(sql`
      select
        (select count(*)::int from relations where from_id = ${id} or to_id = ${id}) as links,
        (select count(*)::int from resources where owner_id = ${id}) as resources`)
    return r.rows[0]
  }

  async function weekly() {
    const ctx = await setup('2026-11-02T02:00:00Z')
    const p = await createProject(ctx)
    const ada = await createPerson(ctx, { name: 'Ada' })
    const bo = await createPerson(ctx, { name: 'Bo' })
    const sync = await createMeeting(ctx)
    const report = await createTask(ctx, p, 'Weekly report', undefined, {
      scheduledOn: '2026-11-02',
      repeat: { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=MO' },
      notes: `Numbers from [@Bo](ctws://person/${bo.id}) first.`,
    })
    const task = { type: 'task', id: report }
    // One link made on the task, one made on the meeting.
    await send(ctx, 'POST', '/relations', {
      from: task,
      to: { type: 'person', id: ada.id },
      note: 'Reads it',
    })
    await send(ctx, 'POST', '/relations', {
      from: { type: 'meeting', id: sync.meetingId },
      to: task,
    })
    for (const [url, name] of [
      ['https://example.org/sheet', 'The sheet'],
      ['https://example.org/template', null],
    ]) {
      await send(ctx, 'POST', '/resources', { owner: task, url, name })
    }
    return { ctx, report, ada }
  }

  it('has the same links and resources, in order, and a mention as its own notes say', async () => {
    const { ctx, report } = await weekly()
    const before = await kept(ctx, report)
    expect(before.links).toHaveLength(3)
    const { nextId } = (await patch(ctx, report, { status: 'done' })).json()
    expect(await kept(ctx, nextId)).toEqual(before)
    // Its links are read for themselves when the server reads links at all.
    const cards = await ctx.db.execute(
      sql`select preview_state as s from resources where owner_id = ${nextId}`,
    )
    expect(cards.rows).toEqual([{ s: 'pending' }, { s: 'pending' }])
    // The finished one keeps its own.
    expect(await kept(ctx, report)).toEqual(before)
  })

  it('takes the copies away with an untouched next one, and makes them once again', async () => {
    const { ctx, report } = await weekly()
    const first = (await patch(ctx, report, { status: 'done' })).json().nextId
    await patch(ctx, report, { status: 'todo' })
    expect(await rowsOfTask(ctx, first)).toEqual({ links: 0, resources: 0 })
    const again = (await patch(ctx, report, { status: 'done' })).json().nextId
    expect(await rowsOfTask(ctx, again)).toEqual({ links: 3, resources: 2 })
  })

  it('copies nothing again when the next one was kept', async () => {
    const { ctx, report, ada } = await weekly()
    const next = (await patch(ctx, report, { status: 'done' })).json().nextId
    const { groups } = await get<RelationsResponse>(ctx, `/relations?type=task&id=${next}`)
    const link = groups.flatMap((g) => g.items).find((i) => i.id === ada.id)!
    // Touched: a link taken off it.
    await send(ctx, 'DELETE', `/relations/${link.relationId}`)
    await patch(ctx, report, { status: 'todo' })
    await patch(ctx, report, { status: 'done' })
    expect(await rowsOfTask(ctx, next)).toEqual({ links: 2, resources: 2 })
    expect((await tasksOf(ctx, (await read(ctx, next)).projectId)).length).toBe(2)
  })

  it('keeps them too when one occurrence is deleted and the series goes on', async () => {
    const { ctx, report } = await weekly()
    const before = await kept(ctx, report)
    await send(ctx, 'DELETE', `/tasks/${report}?series=keep`)
    const [next] = await ctx.db.execute(sql`select id from tasks`).then((r) => r.rows)
    expect(await kept(ctx, String(next!.id))).toEqual(before)
  })
})

describe('two repeating tasks linked to each other', () => {
  const post = async (ctx: Harness, payload: object) => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/relations',
      headers: ctx.authed,
      payload,
    })
    expect(res.statusCode, res.body).toBeLessThan(300)
  }
  const linksOf = async (ctx: Harness, id: string) => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/relations?type=task&id=${id}`,
      headers: ctx.authed,
    })
    return res.json<RelationsResponse>().groups.flatMap((g) => g.items.map((i) => i.id))
  }
  const done = async (ctx: Harness, id: string) =>
    (await patch(ctx, id as TaskId, { status: 'done' })).json<{ nextId: TaskId }>().nextId

  async function linked() {
    const ctx = await setup('2026-11-02T02:00:00Z')
    const p = await createProject(ctx)
    const repeat = { kind: 'rule', rule: 'FREQ=DAILY' } as const
    const fields = { scheduledOn: '2026-11-02', repeat }
    const a = await createTask(ctx, p, 'Run', undefined, fields)
    const b = await createTask(ctx, p, 'Stretch', undefined, fields)
    await post(ctx, { from: { type: 'task', id: a }, to: { type: 'task', id: b }, note: 'After' })
    return { ctx, a: a as string, b: b as string }
  }

  it('each new one is linked to the newest of the other alone, however long it goes', async () => {
    let { ctx, a, b } = await linked()
    for (let round = 0; round < 20; round++) {
      a = await done(ctx, a)
      expect(await linksOf(ctx, a), `run ${round}`).toEqual([b])
      b = await done(ctx, b)
      expect(await linksOf(ctx, b), `stretch ${round}`).toEqual([a])
    }
  })

  it('gathers what older ones collected into one link', async () => {
    const { ctx, a, b } = await linked()
    const a2 = await done(ctx, a)
    await post(ctx, { from: { type: 'task', id: b }, to: { type: 'task', id: a2 } })
    expect((await linksOf(ctx, b)).sort()).toEqual([a, a2].sort())
    expect(await linksOf(ctx, await done(ctx, b))).toEqual([a2])
  })

  it('gives the link back when the one it was moved to is taken back', async () => {
    const { ctx, a, b } = await linked()
    const a2 = await done(ctx, a)
    const b2 = await done(ctx, b)
    expect(await linksOf(ctx, b2)).toEqual([a2])
    await patch(ctx, a as TaskId, { status: 'todo' })
    expect(await linksOf(ctx, b2)).toEqual([a])
    expect((await linksOf(ctx, a)).sort()).toEqual([b, b2].sort())
  })

  it('leaves a link to an older one of its own series as it was made', async () => {
    const { ctx, a } = await linked()
    const a2 = await done(ctx, a)
    await post(ctx, { from: { type: 'task', id: a2 }, to: { type: 'task', id: a } })
    expect(await linksOf(ctx, await done(ctx, a2))).toContain(a)
  })
})
