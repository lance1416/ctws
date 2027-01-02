import type { TaskId, TodayTaskResponse, WorkspaceId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Queryable } from '../../src/platform/db/client'
import { fromEach } from '../../src/shell/hub/join'
import { workspaces } from '../../src/shell/auth/tables'
import * as membership from '../../src/shell/auth/membership'
import { createProject, createTask } from '../helpers/builders'
import { listed, ok, restore, send } from '../helpers/deletions'
import { hubWorld, type HubWorld } from '../helpers/hub'
import { makeTeam, removeMember } from '../helpers/teams'

/** The day of a person, joined from his own hub and his teams. */
const NOW = new Date('2026-10-22T09:00:00Z')
const TODAY = '2026-10-22'
const MINUTE = 60_000

let now = NOW
let world: HubWorld
const start = async (opts: Partial<Parameters<typeof hubWorld>[0]> = {}) => {
  now = NOW
  world = await hubWorld({ clock: () => now, ...opts })
  onTestFinished(world.root.stop)
  return world
}
afterEach(() => void vi.restoreAllMocks())

type Row = TodayTaskResponse & { workspaceId: WorkspaceId }
const rows = async (who: HubWorld['ada'], list: 'today' | 'ready') =>
  (await ok<{ tasks: Row[] }>(who.at, 'GET', `/hub/${list}`)).tasks
const titles = async (who: HubWorld['ada'], list: 'today' | 'ready') =>
  (await rows(who, list)).map((t) => t.title)

describe('today of a person', () => {
  it('has the private tasks and, of each team, those with his name', async () => {
    const { ada, bo, cy, teams, task, wire } = await start()
    const plan = { scheduledOn: TODAY }
    await task(ada, undefined, 'mine', plan)
    await task(bo, undefined, 'private of Bo', plan)
    await task(cy, undefined, 'private of Cy', plan)
    for (const [n, team] of teams.entries()) {
      await task(ada, team, `Ada ${n}`, { ...plan, assigneeId: ada.id })
      await task(ada, team, `Bo ${n}`, { ...plan, assigneeId: bo.id })
      await task(ada, team, `nobody ${n}`, plan)
    }
    const heard = wire()
    onTestFinished(heard.stop)
    expect((await rows(ada, 'today')).map((t) => [t.title, t.workspaceId])).toEqual([
      ['mine', ada.home],
      ['Ada 0', teams[0]],
      ['Ada 1', teams[1]],
    ])
    expect(await titles(bo, 'today')).toEqual(['private of Bo', 'Bo 0', 'Bo 1'])
    expect(await titles(cy, 'today')).toEqual(['private of Cy'])
    expect(heard.two()).toEqual([])
  })

  it('has every team of many, in the order in which he joined them', async () => {
    const { root, ada, teams, task } = await start()
    const all = [...teams]
    for (const name of ['Third', 'Fourth', 'Fifth', 'Sixth']) {
      now = new Date(now.getTime() + MINUTE)
      all.push(await makeTeam(root, root, name))
    }
    for (const team of [...all].reverse())
      await task(ada, team, 'one', { assigneeId: ada.id, scheduledOn: TODAY })
    expect((await rows(ada, 'today')).map((t) => t.workspaceId)).toEqual(all)
  })

  it('puts each part together by deadline, whichever place it is from', async () => {
    const { ada, teams, task } = await start()
    const mine = { assigneeId: ada.id }
    await task(ada, undefined, 'late', { dueAt: '2026-10-20T12:00:00Z' })
    await task(ada, undefined, 'due', { dueAt: '2026-10-22T17:00:00Z' })
    await task(ada, undefined, 'planned', { scheduledOn: TODAY })
    await task(ada, teams[0], 'T planned', { ...mine, scheduledOn: TODAY })
    await task(ada, teams[0], 'T due', { ...mine, dueAt: '2026-10-22T12:00:00Z' })
    await task(ada, teams[0], 'T late', { ...mine, dueAt: '2026-10-19T12:00:00Z' })
    await task(ada, teams[0], 'T started', { ...mine, status: 'in_progress' })
    const found = await rows(ada, 'today')
    expect(found.map((t) => `${t.segment}: ${t.title}`)).toEqual([
      'overdue: T late',
      'overdue: late',
      'today: T due',
      'today: due',
      'today: planned',
      'today: T planned',
      'in_progress: T started',
    ])
  })

  it('is, for who is in no team, the answer that his own page gives', async () => {
    const { cy, task } = await start()
    const other = await createProject(cy.at, 'Other')
    for (const [n, title] of ['one', 'two', 'three', 'four'].entries()) {
      now = new Date(NOW.getTime() + n * MINUTE)
      await task(cy, undefined, `plan ${title}`, { scheduledOn: TODAY })
      await createTask(cy.at, other, `due ${title}`, undefined, { dueAt: '2026-10-22T12:00:00Z' })
      await task(cy, undefined, `late ${title}`, { dueAt: '2026-10-20T12:00:00Z' })
      await task(cy, undefined, `started ${title}`, { status: 'in_progress' })
      await createTask(cy.at, other, `ready ${title}`)
    }
    for (const list of ['today', 'ready'] as const) {
      const { tasks } = await ok(cy.at, 'GET', `/tasks?view=${list}`)
      expect(tasks.length).toBeGreaterThan(3)
      // Only the hub may have a parent in Ready, so only there each says whether it is one.
      const more = { workspaceId: cy.home, ...(list === 'ready' && { children: null }) }
      const own = (tasks as object[]).map((t) => ({ ...t, ...more }))
      expect(await rows(cy, list), list).toEqual(own)
    }
  })

  it('goes by the day of the reader, not of who gave the task', async () => {
    // 06:00 in London is still the evening before in Vancouver.
    const { ada, bo, teams, task } = await start({
      timezone: 'Europe/London',
      zoneOfBo: 'America/Vancouver',
    })
    now = new Date('2026-10-22T06:00:00Z')
    for (const who of [ada, bo]) {
      await task(ada, teams[0], '21', { assigneeId: who.id, scheduledOn: '2026-10-21' })
      await task(ada, teams[0], '22', { assigneeId: who.id, scheduledOn: '2026-10-22' })
      await task(ada, teams[0], 'due', { assigneeId: who.id, dueAt: '2026-10-21T20:00:00Z' })
    }
    const said = async (who: HubWorld['ada']) =>
      (await rows(who, 'today')).map((t) => `${t.segment}: ${t.title}`)
    expect(await said(bo)).toEqual(['today: due', 'today: 21'])
    expect(await said(ada)).toEqual(['overdue: due', 'today: 21', 'today: 22'])
  })
})

describe('ready to start', () => {
  it('has what is new at the top, the newest first, until it is opened', async () => {
    const { ada, bo, at, teams, task } = await start()
    const at5 = (n: number) => (now = new Date(NOW.getTime() + n * 5 * MINUTE))
    const mine = { assigneeId: bo.id }
    await task(bo, undefined, 'mine')
    const old = await task(ada, teams[0], 'given last')
    at5(1)
    await task(bo, teams[1], 'by myself', mine)
    await task(ada, teams[1], 'given first', mine)
    at5(2)
    await ok(at(ada, teams[0]), 'PATCH', `/tasks/${old}`, mine)
    expect((await rows(bo, 'ready')).map((t) => [t.title, t.isNewToMe])).toEqual([
      ['given last', true],
      ['given first', true],
      ['mine', false],
      ['by myself', false],
    ])
    expect(await rows(bo, 'ready')).toSatisfy((all: object[]) =>
      all.every((t) => !('newSince' in t)),
    )
    await ok(at(bo, teams[0]), 'POST', `/tasks/${old}/seen`)
    expect(await titles(bo, 'ready')).toEqual(['given first', 'mine', 'given last', 'by myself'])
  })

  it('leaves no task unseen that somebody gave him, and keeps one in the inbox of a team', async () => {
    const { ada, bo, at, teams, task } = await start()
    const team = at(ada, teams[0])
    const { projects } = await ok(team, 'GET', '/projects')
    const mine = { assigneeId: bo.id }
    const inInbox = await createTask(team, projects[0].id, 'in the inbox', undefined, mine)
    const blocked = await task(ada, teams[0], 'blocked', mine)
    await ok(team, 'PUT', `/tasks/${blocked}/dependencies/${await task(ada, teams[0], 'first')}`)
    const later = await task(ada, teams[0], 'in the backlog', { ...mine, status: 'backlog' })
    const planned = await task(ada, teams[0], 'another day', { ...mine, scheduledOn: '2026-10-30' })
    const parent = await task(ada, teams[0], 'parent', mine)
    const { projectId } = await ok(team, 'GET', `/tasks/${parent}`)
    await createTask(team, projectId, 'child', parent)
    await createTask(team, projectId, 'done child', parent, { status: 'done' })
    await task(ada, teams[0], 'done', { ...mine, status: 'done' })
    const found = await ok<{ tasks: (Row & Pick<TodayTaskResponse, 'children'>)[] }>(
      bo.at,
      'GET',
      '/hub/ready',
    )
    const said = found.tasks.map((t) => [t.title, t.isNewToMe, t.scheduledOn, t.children])
    expect(said.sort()).toEqual([
      ['another day', true, '2026-10-30', null],
      ['blocked', true, null, null],
      ['in the backlog', true, null, null],
      ['in the inbox', true, null, null],
      ['parent', true, null, { done: 1, counted: 2, backlog: 0 }],
    ])
    for (const id of [inInbox, blocked, later, planned, parent])
      await ok(at(bo, teams[0]), 'POST', `/tasks/${id}/seen`)
    expect(await titles(bo, 'ready')).toEqual(['in the inbox'])
    // The page of the team says what it said.
    const own = await ok(at(bo, teams[0]), 'GET', '/tasks?view=ready&person=me')
    expect(own.tasks).toEqual([])
  })

  it('has a new one in progress once in all: a leaf in Today, a parent here', async () => {
    const { ada, bo, at, teams, task } = await start()
    const mine = { assigneeId: bo.id }
    await task(ada, teams[0], 'leaf', { ...mine, status: 'in_progress' })
    const parent = await task(ada, teams[0], 'parent', mine)
    const { projectId } = await ok(at(ada, teams[0]), 'GET', `/tasks/${parent}`)
    await createTask(at(ada, teams[0]), projectId, 'child', parent, { status: 'in_progress' })
    expect(await titles(bo, 'today')).toEqual(['leaf'])
    expect(await titles(bo, 'ready')).toEqual(['parent'])
  })
})

describe('a team that is no more his', () => {
  const planned = async () => {
    const { bo, ada, teams, task } = await start()
    await task(bo, undefined, 'mine', { scheduledOn: TODAY })
    const ids: TaskId[] = []
    for (const [n, team] of teams.entries())
      ids.push(await task(ada, team, `T${n}`, { assigneeId: bo.id, scheduledOn: TODAY }))
    expect(await titles(bo, 'today')).toEqual(['mine', 'T0', 'T1'])
    return ids
  }

  it('gives no row when it is deleted, and all of them when it is back', async () => {
    await planned()
    const { ada, bo, at, teams } = world
    const before = await rows(bo, 'today')
    await ok(at(ada, teams[0]), 'POST', '/teams/this/remove', { name: 'First' })
    expect(await titles(bo, 'today')).toEqual(['mine', 'T1'])
    const { deletions } = await listed(ada.at, '?type=team')
    await restore(ada.at, deletions[0]!.id)
    expect(await rows(bo, 'today')).toEqual(before)
  })

  it('gives no row once he is out of it, also when that is after his teams were read', async () => {
    await planned()
    const { root, bo, teams } = world
    const teamsOf = membership.teamsOf
    vi.spyOn(membership, 'teamsOf').mockImplementationOnce(async (...asked) => {
      const found = await teamsOf(...asked)
      await removeMember(root, teams[0], bo.at)
      return found
    })
    const reads = vi.spyOn(membership, 'membershipOf')
    expect(await titles(bo, 'today')).toEqual(['mine', 'T1'])
    // His name goes from his tasks too, so the rows alone do not show that it was asked.
    const said = await Promise.all(reads.mock.results.map((r) => r.value))
    // They are asked at once, and either may come first.
    expect(said.map((found) => found?.workspaceId ?? null).sort()).toEqual([teams[1], null].sort())
  })

  it('gives no row of one that is deleted after his teams were read', async () => {
    await planned()
    const { root, bo, teams } = world
    const teamsOf = membership.teamsOf
    vi.spyOn(membership, 'teamsOf').mockImplementationOnce(async (...asked) => {
      const found = await teamsOf(...asked)
      const deletedUntil = new Date('2026-11-22T00:00:00Z')
      await root.db.update(workspaces).set({ deletedUntil }).where(eq(workspaces.id, teams[0]))
      return found
    })
    expect(await titles(bo, 'today')).toEqual(['mine', 'T1'])
  })

  it('gives no row while the server has teams turned off', async () => {
    await planned()
    world.root.env.teams = false
    expect(await titles(world.bo, 'today')).toEqual(['mine'])
  })
})

describe('the reads behind one page', () => {
  it('take three connections at most, however much the page asks at once', async () => {
    const { root, ada } = await start()
    for (const name of ['Third', 'Fourth', 'Fifth']) await makeTeam(root, root, name)
    let busy = 0
    let most = 0
    const transaction = root.db.transaction.bind(root.db)
    const counted: typeof transaction = async (...asked) => {
      most = Math.max(most, (busy += 1))
      return transaction(...asked).finally(() => (busy -= 1))
    }
    vi.spyOn(root.db, 'transaction').mockImplementation(counted as never)
    const window = `from=${TODAY}&to=${TODAY}`
    const paths = ['today', 'ready', 'reminders', `calendar?${window}`, `review?${window}`]
    await Promise.all(paths.map((path) => ok(ada.at, 'GET', `/hub/${path}`)))
    expect([most, busy]).toEqual([3, 0])
  })

  it('run without JIT, which stays as it was for every other', async () => {
    const { root, ada } = await start()
    const jit = async (q: Queryable) =>
      (await q.execute<{ jit: string }>(sql`show jit`)).rows[0]!.jit
    const before = await jit(root.db)
    const home = { workspaceId: ada.home, isTeam: false, zone: 'UTC', by: ada.id, now: NOW }
    const asker = { home, account: { id: ada.id, homeId: ada.home }, teamsOn: true }
    expect(await fromEach(root.db, asker, jit)).toEqual(['off', 'off', 'off'])
    expect(await jit(root.db)).toBe(before)
  })
})

it('does not answer on the page of a team', async () => {
  const { ada, at, teams } = await start()
  for (const path of [
    'today',
    'ready',
    'reminders',
    'weeks',
    `calendar?from=${TODAY}&to=${TODAY}`,
    `review?from=${TODAY}&to=${TODAY}`,
    `finished?from=${TODAY}&to=${TODAY}`,
  ]) {
    expect((await send(at(ada, teams[0]), 'GET', `/hub/${path}`)).statusCode, path).toBe(403)
    expect((await send(ada.at, 'GET', `/hub/${path}`)).statusCode, path).toBe(200)
  }
})
