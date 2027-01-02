import { DELETION_REFUSALS, type DeletionId, type TaskId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createChain, createPerson, createProject, createTask } from '../../helpers/builders'
import { listed, ok, remove, restore, rowsOfAll, send, taskOf } from '../../helpers/deletions'
import { type Harness, setupWith } from '../../helpers/harness'

/** A task brought back: all that went with it as it was, and what has changed since left alone. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  let now = new Date('2026-12-28T09:00:00Z')
  const ctx = await setupWith(cleanups, undefined, { clock: () => now, timezone: 'Europe/London' })
  return { ctx, at: (next: string) => void (now = new Date(next)) }
}

const NOTHING = {
  elsewhere: null,
  renamedFrom: null,
  repeatsNoMore: false,
  seriesStays: false,
  leftElsewhere: 0,
  personLeft: null,
  missingConnections: 0,
}

const relate = (ctx: Harness, a: object, b: object, note?: string) =>
  ok(ctx, 'POST', '/relations', { from: a, to: b, ...(note ? { note } : {}) })
const task = (id: string) => ({ type: 'task', id })
const person = (id: string) => ({ type: 'person', id })
const waits = (ctx: Harness, id: TaskId, blocker: TaskId) =>
  ok(ctx, 'PUT', `/tasks/${id}/dependencies/${blocker}`)
const edges = async (ctx: Harness) =>
  (await ctx.db.execute(sql`select blocker_id, blocked_id from task_dependencies order by 1, 2`))
    .rows
const relations = async (ctx: Harness) =>
  (
    await ctx.db.execute(
      sql`select from_id, to_id, origin, note, excerpt from relations order by origin, from_id, to_id`,
    )
  ).rows as { from_id: string; to_id: string; origin: string; note: string | null }[]

/** All a delete of a task touches. */
const TABLES = [
  'tasks',
  'task_dependencies',
  'events',
  'relations',
  'resources',
  'reminders',
  'save_marks',
  'unlinked_dismissed',
  'tombstones',
  'file_deletes',
]

describe('a task brought back', () => {
  it('is as it was to the last value, with everything under it and on it', async () => {
    const { ctx, at } = await setup()
    const project = await createProject(ctx, 'Move to Hackney')
    const { stages } = await ok(ctx, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: 'Booked' }],
    })
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const root = await createTask(ctx, project, 'Flat')
    const aim = await createTask(ctx, project, 'Measure the windows', root, {
      notes: `Ask [@Lena](ctws://person/${lena.id}) first.`,
      dueAt: '2027-01-05T16:00:00Z',
      stageId: stages[0].id,
    })
    const [sub, other] = [
      await createTask(ctx, project, 'Find the tape', aim, { scheduledOn: '2026-12-30' }),
      await createTask(ctx, project, 'Order the blinds'),
    ]
    await createTask(ctx, project, 'Call the agent', root)
    await waits(ctx, other, aim)
    await waits(ctx, sub, other)
    await relate(ctx, task(aim), person(lena.id), 'she has the keys')
    await ok(ctx, 'POST', '/notes', { body: `See [@windows](ctws://task/${aim}) again.` })
    await ok(ctx, 'POST', '/resources', { owner: task(aim), url: 'https://example.com/sizes' })
    await ok(ctx, 'PUT', `/reminders/task/${sub}`, { onDay: '2026-12-29', why: 'before noon' })
    await send(ctx, 'PATCH', `/tasks/${sub}`, { status: 'in_progress' })
    // Finer than a page or a Date can say.
    await ctx.db.execute(sql`
      update tasks set created_at = '2026-12-01 10:00:00.123456+00' where id = ${aim}`)
    await ctx.db.execute(sql`
      insert into save_marks (workspace_id, editor, save, wrote)
      select workspace_id, 'editor-1', 7, id from tasks where id = ${sub}`)
    await ctx.db.execute(sql`
      insert into unlinked_dismissed
        (workspace_id, target_type, target_id, source_type, source_id, excerpt, created_at)
      select workspace_id, 'person', ${lena.id}, 'task', id, 'Lena', created_at
      from tasks where id = ${aim}`)
    const before = await rowsOfAll(ctx, TABLES)
    for (const table of TABLES.slice(0, 8)) expect(before[table], table).not.toEqual([])

    at('2026-12-28T09:10:00Z')
    const id = await remove(ctx, `/tasks/${aim}`)
    expect((await send(ctx, 'GET', `/tasks/${aim}`)).statusCode).toBe(404)
    at('2026-12-28T09:20:00Z')
    expect(await restore(ctx, id)).toEqual({
      type: 'task',
      objectId: aim,
      title: 'Measure the windows',
      in: { type: 'task', id: root, title: 'Flat' },
      archived: false,
      meeting: null,
      ...NOTHING,
    })

    const after = await rowsOfAll(ctx, TABLES)
    // The parent's own status went and came back, and its log and its edit time say so.
    const but = (rows: Record<string, any[]>) => ({
      ...rows,
      events: rows.events!.filter((e) => e.object_id !== root),
      tasks: rows.tasks!.map((t) => (t.id === root ? { ...t, updated_at: null } : t)),
    })
    expect(but(after)).toEqual(but(before))
  })

  it('is told of an archived project, and of the place it has in the list of none', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Old flat')
    const id = await remove(ctx, `/tasks/${await createTask(ctx, project, 'Keys')}`)
    await ok(ctx, 'PATCH', `/projects/${project}`, { archived: true })
    expect(await restore(ctx, id)).toMatchObject({
      in: { type: 'project', id: project, title: 'Old flat' },
      archived: true,
    })
  })
})

describe('where a task goes back to', () => {
  it('is its project when its parent is gone', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const [root, child] = await createChain(ctx, project, 3)
    const id = await remove(ctx, `/tasks/${child}`)
    await remove(ctx, `/tasks/${root}`)
    expect(await restore(ctx, id)).toMatchObject({
      in: { type: 'project', id: project },
      elsewhere: { why: 'gone', lost: 'task' },
    })
  })

  it('is the Inbox when its project is gone, its parent and its stage with it', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const { stages } = await ok(ctx, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: 'Booked' }],
    })
    const parent = await createTask(ctx, project, 'Parent')
    const child = await createTask(ctx, project, 'Child', parent, { stageId: stages[0].id })
    const leaf = await createTask(ctx, project, 'Leaf', child)
    const id = await remove(ctx, `/tasks/${child}`)
    await ok(ctx, 'DELETE', `/projects/${project}`)
    const back = await restore(ctx, id)
    expect(back).toMatchObject({
      in: { type: 'project', title: 'Inbox' },
      elsewhere: { why: 'gone', lost: 'project' },
    })
    const inbox = back.in!.id
    expect(await taskOf(ctx, child)).toMatchObject({ projectId: inbox, parentId: null })
    expect(await taskOf(ctx, leaf)).toMatchObject({ projectId: inbox, parentId: child })
    const { rows } = await ctx.db.execute(
      sql`select stage_id, stage_since from tasks where id = ${child}`,
    )
    expect(rows).toEqual([{ stage_id: null, stage_since: null }])
  })

  it('is under its parent wherever that is now', async () => {
    const { ctx } = await setup()
    const [from, to] = [await createProject(ctx, 'From'), await createProject(ctx, 'To')]
    const [root, child] = await createChain(ctx, from, 2)
    const id = await remove(ctx, `/tasks/${child}`)
    await ok(ctx, 'PATCH', `/tasks/${root}`, { projectId: to, parentId: null })
    expect(await restore(ctx, id)).toMatchObject({ in: { id: root }, elsewhere: null })
    expect((await taskOf(ctx, child!)).projectId).toBe(to)
  })

  it('is beside a parent that repeats now', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const [root, child] = await createChain(ctx, project, 2)
    const id = await remove(ctx, `/tasks/${child}`)
    await ok(ctx, 'PATCH', `/tasks/${root}`, {
      scheduledOn: '2026-12-30',
      repeat: { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=WE' },
    })
    expect(await restore(ctx, id)).toMatchObject({
      in: { type: 'project', id: project },
      elsewhere: { why: 'no_subtasks', lost: null },
    })
    expect((await taskOf(ctx, root!)).repeat).not.toBeNull()
  })

  it('is beside a parent that is too deep now', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const [root, child] = await createChain(ctx, project, 3)
    const id = await remove(ctx, `/tasks/${child}`)
    const deep = await createChain(ctx, project, 8)
    await ok(ctx, 'PATCH', `/tasks/${root}`, {
      projectId: project,
      parentId: deep.at(-1),
    })
    expect(await restore(ctx, id)).toMatchObject({ elsewhere: { why: 'no_subtasks' } })
  })

  it('makes its parent a parent again: the day that one was planned for goes to it', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const [root, child] = await createChain(ctx, project, 2)
    const id = await remove(ctx, `/tasks/${child}`)
    await ok(ctx, 'PATCH', `/tasks/${root}`, { scheduledOn: '2026-12-31', status: 'done' })
    await restore(ctx, id)
    expect(await taskOf(ctx, root!)).toMatchObject({ scheduledOn: null, status: 'todo' })
    expect(await taskOf(ctx, child!)).toMatchObject({ scheduledOn: '2026-12-31' })
  })
})

describe('what a task that is back is connected to', () => {
  it('waits for the other thing when that is deleted too, whichever is back first', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    const [a, b, c] = [
      await createTask(ctx, project, 'a'),
      await createTask(ctx, project, 'b'),
      await createTask(ctx, project, 'c'),
    ]
    await relate(ctx, task(a), task(b), 'why')
    await waits(ctx, a, b)
    await waits(ctx, c, a)
    const [links, waiting] = [await relations(ctx), await edges(ctx)]
    const first = await remove(ctx, `/tasks/${a}`)
    const second = await remove(ctx, `/tasks/${b}`)

    expect((await restore(ctx, first)).missingConnections).toBe(2)
    expect(await relations(ctx)).toEqual([])
    expect(await edges(ctx)).toEqual([{ blocker_id: a, blocked_id: c }])
    expect((await restore(ctx, second)).missingConnections).toBe(0)
    expect(await relations(ctx)).toEqual(links)
    expect(await edges(ctx)).toEqual(waiting)

    // The other way round: the second one's copy says nothing of the first.
    const [third, fourth] = [await remove(ctx, `/tasks/${a}`), await remove(ctx, `/tasks/${b}`)]
    await restore(ctx, fourth)
    expect((await restore(ctx, third)).missingConnections).toBe(0)
    expect(await relations(ctx)).toEqual(links)
  })

  it('drops what is gone for good without a word', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    const [a, b] = [await createTask(ctx, project, 'a'), await createTask(ctx, project, 'b')]
    await relate(ctx, task(a), task(b))
    const [first, second] = [await remove(ctx, `/tasks/${a}`), await remove(ctx, `/tasks/${b}`)]
    await ok(ctx, 'DELETE', `/deletions/${second}`)
    expect((await restore(ctx, first)).missingConnections).toBe(0)
  })

  it('is connected to what the other was merged into since', async () => {
    const { ctx } = await setup()
    const [gone, kept] = [
      await ok(ctx, 'POST', '/organisations', { name: 'Hackney Lets' }),
      await ok(ctx, 'POST', '/organisations', { name: 'Hackney Lettings' }),
    ]
    const id = await createTask(ctx, await createProject(ctx), 'a')
    await relate(ctx, task(id), { type: 'organisation', id: gone.id })
    const deletion = await remove(ctx, `/tasks/${id}`)
    await ok(ctx, 'POST', `/organisations/${gone.id}/merge`, { into: kept.id })
    await restore(ctx, deletion)
    expect(await relations(ctx)).toEqual([
      expect.objectContaining({ from_id: id, to_id: kept.id, origin: 'manual' }),
    ])
  })

  it('has both back when two that are linked come back at the same moment', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    for (let i = 0; i < 5; i++) {
      const [a, b] = [await createTask(ctx, project, 'a'), await createTask(ctx, project, 'b')]
      await relate(ctx, task(a), task(b))
      await waits(ctx, a, b)
      const ids = [await remove(ctx, `/tasks/${a}`), await remove(ctx, `/tasks/${b}`)]
      await Promise.all(ids.map((id) => restore(ctx, id)))
      expect((await relations(ctx)).length).toBe(i + 1)
      expect((await edges(ctx)).length).toBe(i + 1)
    }
  })

  it('loses no link when the other is deleted while it comes back', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    for (let i = 0; i < 5; i++) {
      const [a, b] = [await createTask(ctx, project, 'a'), await createTask(ctx, project, 'b')]
      await relate(ctx, task(a), task(b))
      const first = await remove(ctx, `/tasks/${a}`)
      const [, second] = await Promise.all([restore(ctx, first), remove(ctx, `/tasks/${b}`)])
      await restore(ctx, second)
      expect((await relations(ctx)).length).toBe(i + 1)
    }
  })

  it('has no wait that would close a loop made since', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    const [x, a, y] = [
      await createTask(ctx, project, 'x'),
      await createTask(ctx, project, 'a'),
      await createTask(ctx, project, 'y'),
    ]
    await waits(ctx, a, x)
    await waits(ctx, y, a)
    const id = await remove(ctx, `/tasks/${a}`)
    await waits(ctx, x, y)
    await restore(ctx, id)
    const now = (await edges(ctx)) as { blocker_id: string; blocked_id: string }[]
    expect(now).toHaveLength(2)
    expect(now).toContainEqual({ blocker_id: y, blocked_id: x })
  })

  it('is named by the texts of now, not by those of then', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    const aim = await createTask(ctx, project, 'aim')
    const say = `About [@aim](ctws://task/${aim}).`
    const kept = await ok(ctx, 'POST', '/notes', { body: say })
    const dropped = await ok(ctx, 'POST', '/notes', { body: say })
    const added = await ok(ctx, 'POST', '/notes', { body: 'Nothing yet.' })
    const id = await remove(ctx, `/tasks/${aim}`)
    await ok(ctx, 'PATCH', `/notes/${dropped.id}`, { body: 'Nothing any more.' })
    await ok(ctx, 'PATCH', `/notes/${added.id}`, { body: say })
    await restore(ctx, id)
    const by = (await relations(ctx)).filter((r) => r.to_id === aim).map((r) => r.from_id)
    expect(by.sort()).toEqual([kept.id, added.id].sort())
  })

  it('names again what was deleted when it went, and is back before it', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    const other = await createTask(ctx, project, 'other')
    const aim = await createTask(ctx, project, 'aim', undefined, {
      notes: `After [@other](ctws://task/${other}).`,
    })
    const first = await remove(ctx, `/tasks/${other}`)
    const second = await remove(ctx, `/tasks/${aim}`)
    await restore(ctx, first)
    await restore(ctx, second)
    expect(await relations(ctx)).toEqual([
      expect.objectContaining({ from_id: aim, to_id: other, origin: 'mention' }),
    ])
  })
})

describe('a repeating task that was skipped', () => {
  const MONTHLY = { kind: 'rule' as const, rule: 'FREQ=MONTHLY;BYMONTHDAY=28' }
  const TWICE = { kind: 'rule' as const, rule: 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28' }
  const rent = async (ctx: Harness) => {
    const project = await createProject(ctx, 'Flat')
    const id = await createTask(ctx, project, 'Pay the rent', undefined, {
      scheduledOn: '2026-12-28',
      repeat: MONTHLY,
    })
    await ok(ctx, 'POST', '/resources', { owner: task(id), url: 'https://example.com/bank' })
    return { project, id }
  }
  const all = async (ctx: Harness, project: string) =>
    (await ok(ctx, 'GET', `/tasks?projectId=${project}`)).tasks as {
      id: TaskId
      status: string
      repeat: unknown
      scheduledOn: string
    }[]
  const skipped = async (ctx: Harness, project: string, id: TaskId) => {
    const deletion = await remove(ctx, `/tasks/${id}?series=keep`)
    const [next] = await all(ctx, project)
    return { deletion, next: next!.id }
  }
  const again = async (ctx: Harness, deletion: DeletionId) =>
    (await restore(ctx, deletion)).repeatsNoMore

  it('comes back in place of the next one, that nobody touched', async () => {
    const { ctx, at } = await setup()
    const { project, id } = await rent(ctx)
    const before = await taskOf(ctx, id)
    const { deletion, next } = await skipped(ctx, project, id)
    expect(next).not.toBe(id)
    at('2026-12-29T09:00:00Z')
    expect(await again(ctx, deletion)).toBe(false)
    expect(await all(ctx, project)).toHaveLength(1)
    expect(await taskOf(ctx, id)).toEqual(before)
    // It makes its next again when it is done.
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    expect(await all(ctx, project)).toHaveLength(2)
  })

  const TOUCHES: [string, (ctx: Harness, id: TaskId) => Promise<unknown>][] = [
    ['another name', (ctx, id) => ok(ctx, 'PATCH', `/tasks/${id}`, { title: 'Pay it' })],
    ['a reminder', (ctx, id) => ok(ctx, 'PUT', `/reminders/task/${id}`, { onDay: '2027-01-02' })],
    [
      'a web link',
      (ctx, id) =>
        ok(ctx, 'POST', '/resources', { owner: task(id), url: 'https://example.com/new' }),
    ],
    [
      'a connection',
      async (ctx, id) => relate(ctx, task(id), person((await createPerson(ctx, { name: 'M' })).id)),
    ],
    ['another repeat', (ctx, id) => ok(ctx, 'PATCH', `/tasks/${id}`, { repeat: TWICE })],
  ]
  it.each(TOUCHES)('comes back without its repeat when the next has %s', async (_, touch) => {
    const { ctx, at } = await setup()
    const { project, id } = await rent(ctx)
    const { deletion, next } = await skipped(ctx, project, id)
    at('2026-12-29T09:00:00Z')
    await touch(ctx, next)
    expect(await again(ctx, deletion)).toBe(true)
    const now = await all(ctx, project)
    expect(now).toHaveLength(2)
    expect((await taskOf(ctx, id)).repeat).toBeNull()
    expect((await taskOf(ctx, next)).repeat).not.toBeNull()
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    expect(await all(ctx, project)).toHaveLength(2)
  })

  it('comes back without it when the next is done or skipped, and the one after is open', async () => {
    for (const how of ['done', 'skipped']) {
      const { ctx } = await setup()
      const { project, id } = await rent(ctx)
      const { deletion, next } = await skipped(ctx, project, id)
      if (how === 'done') await ok(ctx, 'PATCH', `/tasks/${next}`, { status: 'done' })
      else await remove(ctx, `/tasks/${next}?series=keep`)
      expect(await again(ctx, deletion), how).toBe(true)
    }
  })

  it('keeps it when nothing of the series is open, and goes on with it', async () => {
    const { ctx } = await setup()
    const { project, id } = await rent(ctx)
    const { deletion, next } = await skipped(ctx, project, id)
    await remove(ctx, `/tasks/${next}?series=stop`)
    expect(await again(ctx, deletion)).toBe(false)
    expect((await taskOf(ctx, id)).repeat).not.toBeNull()
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    expect(await all(ctx, project)).toHaveLength(2)
  })

  const nextOf = async (ctx: Harness, id: string) =>
    (await ctx.db.execute(sql`select next_id from tasks where id = ${id}`)).rows[0]!.next_id
  const twoOf = async (ctx: Harness) => {
    const { project, id } = await rent(ctx)
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    return { project, id, next: (await nextOf(ctx, id)) as TaskId }
  }

  it.each([
    ['next', 'id', 'next', 'id'],
    ['id', 'next', 'id', 'next'],
    ['next', 'id', 'id', 'next'],
    ['id', 'next', 'next', 'id'],
  ] as const)(
    'is linked to its next again: %s and %s deleted, %s and %s back',
    async (a, b, c, d) => {
      const { ctx } = await setup()
      const { project, ...two } = await twoOf(ctx)
      const gone = { [a]: await remove(ctx, `/tasks/${two[a]}?series=stop`) } as Record<
        string,
        DeletionId
      >
      gone[b] = await remove(ctx, `/tasks/${two[b]}?series=stop`)
      await restore(ctx, gone[c]!)
      await restore(ctx, gone[d]!)
      expect(await nextOf(ctx, two.id)).toBe(two.next)
      await ok(ctx, 'PATCH', `/tasks/${two.id}`, { status: 'todo' })
      await ok(ctx, 'PATCH', `/tasks/${two.id}`, { status: 'done' })
      expect(await all(ctx, project)).toHaveLength(2)
    },
  )

  it('is linked again also when one goes a second time in between', async () => {
    const { ctx } = await setup()
    const { id, next } = await twoOf(ctx)
    const first = await remove(ctx, `/tasks/${id}?series=stop`)
    const second = await remove(ctx, `/tasks/${next}?series=stop`)
    await restore(ctx, first)
    const third = await remove(ctx, `/tasks/${id}?series=stop`)
    await restore(ctx, second)
    await restore(ctx, third)
    expect(await nextOf(ctx, id)).toBe(next)
  })

  it('has no repeat when the one before it was done again and made another', async () => {
    const { ctx } = await setup()
    const { project, id, next } = await twoOf(ctx)
    const deletion = await remove(ctx, `/tasks/${next}?series=stop`)
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'todo' })
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    expect(await again(ctx, deletion)).toBe(true)
    expect((await taskOf(ctx, next)).repeat).toBeNull()
    expect((await all(ctx, project)).filter((t) => t.repeat && t.status === 'todo')).toHaveLength(1)
  })

  it('makes no second when the skipped one and its next are both back', async () => {
    const { ctx } = await setup()
    const { project, id } = await rent(ctx)
    const { deletion, next } = await skipped(ctx, project, id)
    const later = await remove(ctx, `/tasks/${next}?series=stop`)
    await restore(ctx, deletion)
    await restore(ctx, later)
    expect(await nextOf(ctx, id)).toBe(next)
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    expect(await all(ctx, project)).toHaveLength(2)
  })

  it('takes the place of its next also after a version that added a column', async () => {
    const { ctx } = await setup()
    const { project, id } = await rent(ctx)
    const { deletion } = await skipped(ctx, project, id)
    await ctx.db.execute(sql`alter table tasks add column added text not null default 'new'`)
    expect(await again(ctx, deletion)).toBe(false)
    expect(await all(ctx, project)).toHaveLength(1)
  })

  it('takes the place of its next also when those the next named have left', async () => {
    const { ctx } = await setup()
    const { project, id } = await rent(ctx)
    const { deletion } = await skipped(ctx, project, id)
    const { id: user } = await ok<{ id: string }>(ctx, 'GET', '/auth/me')
    // The copy has them, and the task that it was made of has nobody any more.
    const named = {
      assignee_id: user,
      assigned_by_id: user,
      assignee_seen_at: '2026-12-28T09:00:00Z',
      completed_by_id: user,
    }
    await ctx.db.execute(sql`
      update deletions set kept = jsonb_set(kept, '{made}', (
        select jsonb_agg(case when g ->> 'table' = 'tasks'
          then jsonb_set(g, '{rows,0}', (g #> '{rows,0}') || ${JSON.stringify(named)}::jsonb)
          else g end)
        from jsonb_array_elements(kept -> 'made') g))
      where id = ${deletion}`)
    expect(await again(ctx, deletion)).toBe(false)
    expect(await all(ctx, project)).toHaveLength(1)
  })

  it('has its repeat again after "Delete and stop"', async () => {
    const { ctx } = await setup()
    const { id } = await rent(ctx)
    const before = await taskOf(ctx, id)
    expect(await again(ctx, await remove(ctx, `/tasks/${id}?series=stop`))).toBe(false)
    expect(await taskOf(ctx, id)).toEqual(before)
  })

  it('is again the next of the one before it, unless that made another', async () => {
    const { ctx } = await setup()
    const { project, id } = await rent(ctx)
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    const next = (await all(ctx, project)).find((t) => t.id !== id)!.id
    const nextOf = async () =>
      (await ctx.db.execute(sql`select next_id from tasks where id = ${id}`)).rows[0]
    await restore(ctx, await remove(ctx, `/tasks/${next}?series=stop`))
    expect(await nextOf()).toEqual({ next_id: next })

    const deletion = await remove(ctx, `/tasks/${next}?series=stop`)
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'todo' })
    await ok(ctx, 'PATCH', `/tasks/${id}`, { status: 'done' })
    const { next_id: made } = (await nextOf()) as { next_id: string }
    await restore(ctx, deletion)
    expect(await nextOf()).toEqual({ next_id: made })
  })
})

describe('a restore that cannot be made', () => {
  it('leaves all as it is when the place of a row is taken', async () => {
    const { ctx } = await setup()
    const id = await remove(ctx, `/tasks/${await createTask(ctx, await createProject(ctx), 'a')}`)
    await ctx.db.execute(sql`create unique index one_rank on tasks (project_id, rank)`)
    await createTask(ctx, (await listed(ctx)).deletions[0]!.in!.id as never, 'b')
    expect((await send(ctx, 'POST', `/deletions/${id}/restore`)).statusCode).toBe(500)
    expect((await listed(ctx)).all).toBe(1)
  })

  it('is refused as too old when the copy has a column that is gone, and the entry stays', async () => {
    const { ctx } = await setup()
    const id = await remove(ctx, `/tasks/${await createTask(ctx, await createProject(ctx), 'a')}`)
    await ctx.db.execute(sql`
      update deletions set kept = replace(kept::text, '"rank"', '"position"')::jsonb`)
    const res = await send(ctx, 'POST', `/deletions/${id}/restore`)
    expect([res.statusCode, res.json().type]).toEqual([409, DELETION_REFUSALS.tooOld])
    expect((await listed(ctx)).all).toBe(1)
  })
})

describe('the pictures of a task’s web links', () => {
  const due = async (ctx: Harness) =>
    (await ctx.db.execute(sql`select due_at from file_deletes`)).rows.map((r) =>
      new Date((r as { due_at: string }).due_at).toISOString(),
    )
  const withPicture = async (ctx: Harness) => {
    const id = await createTask(ctx, await createProject(ctx), 'a')
    const link = await ok(ctx, 'POST', '/resources', { owner: task(id), url: 'https://a.example/' })
    const file = '019f0000-0000-7000-8000-000000000001'
    await ctx.db.execute(sql`
      insert into files (id, workspace_id, key, created_at)
      select ${file}, workspace_id, 'k', now() from tasks where id = ${id}`)
    await ctx.db.execute(sql`update resources set icon_id = ${file} where id = ${link.id}`)
    return { id, file }
  }

  it('wait a day longer than the task, and come back with it', async () => {
    const { ctx } = await setup()
    const { id, file } = await withPicture(ctx)
    const deletion = await remove(ctx, `/tasks/${id}`)
    expect(await due(ctx)).toEqual(['2027-01-28T23:59:59.999Z'])
    await restore(ctx, deletion)
    expect(await due(ctx)).toEqual([])
    const { rows } = await ctx.db.execute(sql`select icon_id from resources`)
    expect(rows).toEqual([{ icon_id: file }])
  })

  it('go at once when it is deleted for ever', async () => {
    const { ctx, at } = await setup()
    const deletion = await remove(ctx, `/tasks/${(await withPicture(ctx)).id}`)
    at('2026-12-28T10:00:00Z')
    await ok(ctx, 'DELETE', `/deletions/${deletion}`)
    expect(await due(ctx)).toEqual(['2026-12-28T10:00:00.000Z'])
  })

  it('that are gone from the store leave the link without one', async () => {
    const { ctx } = await setup()
    const deletion = await remove(ctx, `/tasks/${(await withPicture(ctx)).id}`)
    await ctx.db.execute(sql`delete from files`)
    await restore(ctx, deletion)
    const { rows } = await ctx.db.execute(sql`select url, icon_id from resources`)
    expect(rows).toEqual([{ url: 'https://a.example/', icon_id: null }])
  })
})
