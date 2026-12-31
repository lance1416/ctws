import type { ProjectId, TaskId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createChain,
  createMeeting,
  createPerson,
  createProject,
  createReading,
  createTask,
} from '../helpers/builders'
import { lockTaskTree } from '../../src/modules/tasks/tree'
import { listed, ok, remove, restore, rowsOfAll, send, taskOf } from '../helpers/deletions'
import { type Harness, expectBlockedWhile, setupWith } from '../helpers/harness'

/** A project brought back: its tasks with it, and what was filed in it filed there again. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  let now = new Date('2026-12-28T09:00:00Z')
  const ctx = await setupWith(cleanups, undefined, { clock: () => now, timezone: 'Europe/London' })
  return { ctx, at: (next: string) => void (now = new Date(next)) }
}

const task = (id: string) => ({ type: 'task', id })
const waits = (ctx: Harness, id: TaskId, blocker: TaskId) =>
  ok(ctx, 'PUT', `/tasks/${id}/dependencies/${blocker}`)
const edges = async (ctx: Harness) =>
  (await ctx.db.execute(sql`select blocker_id, blocked_id from task_dependencies order by 1, 2`))
    .rows
const filedIn = async (ctx: Harness, table: string) =>
  (await ctx.db.execute(sql.raw(`select project_id from ${table}`))).rows.map(
    (r) => (r as { project_id: string | null }).project_id,
  )

const TABLES = [
  'projects',
  'project_stages',
  'project_lines',
  'tasks',
  'task_dependencies',
  'person_projects',
  'meetings',
  'reading_items',
  'communications',
  'events',
  'relations',
  'resources',
  'reminders',
  'notes',
  'tombstones',
]

/** A project with a thing of every kind in it. */
async function flat(ctx: Harness) {
  const project = await createProject(ctx, 'Old flat')
  const { stages } = await ok(ctx, 'PUT', `/projects/${project}/stages`, {
    stages: [{ name: 'Booked' }, { name: 'Done' }],
  })
  await ctx.db.execute(sql`
    insert into project_lines (workspace_id, project_id, week, line, updated_at)
    select workspace_id, id, '2026-12-28', 'Keys on Friday', created_at
    from projects where id = ${project}`)
  const [root, child] = await createChain(ctx, project, 3)
  await ok(ctx, 'PATCH', `/tasks/${root}`, { stageId: stages[0].id })
  await createPerson(ctx, { name: 'Lena Fischer', projectIds: [project] })
  await createMeeting(ctx, { title: 'Viewing', projectId: project })
  const book = await createReading(ctx)
  await ok(ctx, 'PATCH', `/reading/${book.id}`, { projectId: project })
  await ok(ctx, 'POST', '/communication', {
    direction: 'sent',
    channel: 'email',
    parties: [{ type: 'address', address: 'a@example.org', role: 'to' }],
    projectId: project,
  })
  await ok(ctx, 'POST', '/resources', {
    owner: { type: 'project', id: project },
    url: 'https://example.com/plan',
  })
  await ok(ctx, 'POST', '/notes', { body: 'Hung on it', anchor: { type: 'project', id: project } })
  return { project, root: root!, child: child! }
}

describe('a project brought back', () => {
  it('is as it was to the last value, with its tasks and all that was filed in it', async () => {
    const { ctx, at } = await setup()
    const { project } = await flat(ctx)
    const before = await rowsOfAll(ctx, TABLES)
    for (const table of TABLES.slice(0, 9)) {
      if (table !== 'task_dependencies') expect(before[table], table).not.toEqual([])
    }
    at('2026-12-28T09:10:00Z')
    const id = await remove(ctx, `/projects/${project}`)
    expect(await filedIn(ctx, 'meetings')).toEqual([null])
    const { color, initials } = before.projects!.find((p: any) => p.id === project) as any
    expect((await listed(ctx)).deletions).toEqual([
      expect.objectContaining({
        type: 'project',
        title: 'Old flat',
        in: null,
        square: { color, initials },
        tasks: 3,
      }),
    ])
    at('2026-12-28T09:20:00Z')
    expect(await restore(ctx, id)).toMatchObject({
      type: 'project',
      objectId: project,
      title: 'Old flat',
      in: null,
      archived: false,
      elsewhere: null,
      missingConnections: 0,
    })
    const but = (rows: Record<string, any[]>) => ({
      ...rows,
      // The note was off it for a while, and says so in when it was last changed.
      notes: rows.notes!.map((n) => ({ ...n, updated_at: null })),
    })
    expect(but(await rowsOfAll(ctx, TABLES))).toEqual(but(before))
  })

  it('takes nothing from the project that a thing has now', async () => {
    const { ctx } = await setup()
    const { project } = await flat(ctx)
    const other = await createProject(ctx, 'New flat')
    const id = await remove(ctx, `/projects/${project}`)
    await ctx.db.execute(sql`update reading_items set project_id = ${other}`)
    await restore(ctx, id)
    expect(await filedIn(ctx, 'reading_items')).toEqual([other])
    expect(await filedIn(ctx, 'communications')).toEqual([project])
  })

  it('leaves a task that went to the Inbox there', async () => {
    const { ctx } = await setup()
    const { project, child } = await flat(ctx)
    const alone = await remove(ctx, `/tasks/${child}`)
    const whole = await remove(ctx, `/projects/${project}`)
    const { in: inbox } = await restore(ctx, alone)
    await restore(ctx, whole)
    expect((await taskOf(ctx, child)).projectId).toBe(inbox!.id)
  })

  it('says of each of its tasks that it comes back with it, and forgets all their names', async () => {
    const { ctx } = await setup()
    const { project, child } = await flat(ctx)
    const id = await remove(ctx, `/projects/${project}`)
    const card = () => ok(ctx, 'GET', `/tombstones/task/${child}`)
    expect((await card()).restore).toMatchObject({
      deletionId: id,
      with: { type: 'project', id: project, title: 'Old flat' },
    })
    await ok(ctx, 'DELETE', `/deletions/${id}`)
    expect(await card()).toMatchObject({
      title: '',
      restore: null,
      place: { projectName: null, path: [] },
    })
  })
})

describe('what its tasks wait for elsewhere', () => {
  const pair = async (ctx: Harness) => {
    const [mine, other] = [await createProject(ctx, 'Mine'), await createProject(ctx, 'Other')]
    const [a, b] = [await createTask(ctx, mine, 'a'), await createTask(ctx, other, 'b')]
    await waits(ctx, a, b)
    await ok(ctx, 'POST', '/relations', { from: task(a), to: task(b) })
    return { mine, other, a, b }
  }

  it.each([
    ['the project first', 0],
    ['the task first', 1],
  ])('is back when both are, %s', async (_, first) => {
    const { ctx } = await setup()
    const { mine, b } = await pair(ctx)
    const before = await edges(ctx)
    const ids = [await remove(ctx, `/projects/${mine}`), await remove(ctx, `/tasks/${b}`)]
    const one = await restore(ctx, ids[first]!)
    expect(one.missingConnections).toBe(first === 0 ? 2 : 0)
    await restore(ctx, ids[1 - first]!)
    expect(await edges(ctx)).toEqual(before)
  })

  it('goes from hand to hand when the first is deleted again in between', async () => {
    const { ctx } = await setup()
    const { mine, other } = await pair(ctx)
    const before = await edges(ctx)
    const first = await remove(ctx, `/projects/${mine}`)
    const second = await remove(ctx, `/projects/${other}`)
    await restore(ctx, first)
    const again = await remove(ctx, `/projects/${mine}`)
    // It holds the wait of a task that is deleted too: that goes to the other's copy.
    expect((await restore(ctx, second)).missingConnections).toBe(2)
    await restore(ctx, again)
    expect(await edges(ctx)).toEqual(before)
  })

  it('stays out where it would close a loop with one made since', async () => {
    const { ctx } = await setup()
    const { mine, other, a, b } = await pair(ctx)
    const c = await createTask(ctx, other, 'c')
    await waits(ctx, c, a)
    const id = await remove(ctx, `/projects/${mine}`)
    await waits(ctx, b, c)
    await restore(ctx, id)
    expect(await edges(ctx)).toHaveLength(2)
    expect(await edges(ctx)).toContainEqual({ blocker_id: c, blocked_id: b })
  })
})

describe('a save under way when the delete comes', () => {
  it('ends first, and is in what comes back', async () => {
    const { ctx } = await setup()
    const { project, child } = await flat(ctx)
    const res = await expectBlockedWhile(
      ctx,
      (tx) => tx.execute(sql`update tasks set title = 'Saved late' where id = ${child}`),
      async () => send(ctx, 'DELETE', `/projects/${project as ProjectId}`),
    )
    await restore(ctx, res.json().undo.deletionId)
    expect((await taskOf(ctx, child)).title).toBe('Saved late')
  })

  it('leaves a task that moves to another project at that moment there, with its log', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Old flat')
    const other = await createProject(ctx, 'New flat')
    const [stays, moves] = [
      await createTask(ctx, project, 'Stays'),
      await createTask(ctx, project, 'Moves'),
    ]
    const logOf = async () =>
      (await ctx.db.execute(sql`select id from events where object_id = ${moves} order by id`)).rows
    const log = await logOf()
    const { workspaceId } = await ok(ctx, 'GET', '/auth/me')
    const res = await expectBlockedWhile(
      ctx,
      async (tx) => {
        await lockTaskTree(tx, workspaceId)
        await tx.execute(sql`update tasks set project_id = ${other} where id = ${moves}`)
      },
      async () => send(ctx, 'DELETE', `/projects/${project}`),
    )
    expect(await logOf()).toEqual(log)
    expect((await listed(ctx)).deletions[0]).toMatchObject({ tasks: 1 })
    await restore(ctx, res.json().undo.deletionId)
    expect((await taskOf(ctx, stays)).projectId).toBe(project)
    expect((await taskOf(ctx, moves)).projectId).toBe(other)
  })
})
