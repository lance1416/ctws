import type { CalendarEntry, ProjectId, TaskId, UserId, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updateTask } from '../../../src/modules/tasks/service'
import type { Db, Tx } from '../../../src/platform/db/client'
import type { Actor } from '../../../src/platform/db/scope'
import { endMembership } from '../../../src/shell/teams/service'
import { createProject, createTask } from '../../helpers/builders'
import { ok, remove, restore, send, taskOf } from '../../helpers/deletions'
import { appWithUser, eventsOf, type Harness, secondUser } from '../../helpers/harness'
import { addMember, inTeam, makeTeam } from '../../helpers/teams'

/** Whose a task of a team is: Ada owns the team, Bo and Cy are in it, and Dee is not. */
const START = new Date('2026-10-22T09:00:00Z')
const TODAY = '2026-10-22'
const TOMORROW = '2026-10-23'
const MINUTE = 60_000

let now: Date
const later = (ms: number) => (now = new Date(now.getTime() + ms))
type Person = { at: Harness; id: UserId; name: string }
let ada: Person
let bo: Person
let cy: Person
let dee: Person
/** Cy without the team in his requests, which he is refused while he is out of it. */
let cyAtHome: Harness
let root: Harness
let team: WorkspaceId
let project: ProjectId

beforeEach(async () => {
  now = START
  root = await appWithUser('ada@example.com', { clock: () => now, env: { teams: true } })
  const named = async (own: Harness, givenName: string) => {
    await ok(own, 'PATCH', '/auth/me', { givenName })
    return { at: own, id: (await ok<{ id: UserId }>(own, 'GET', '/auth/me')).id, name: givenName }
  }
  ada = await named(root, 'Ada')
  bo = await named(await secondUser(root, 'bo@example.com'), 'Bo')
  cy = await named(await secondUser(root, 'cy@example.com'), 'Cy')
  dee = await named(await secondUser(root, 'dee@example.com'), 'Dee')
  team = await makeTeam(root, root)
  for (const who of [bo, cy]) await addMember(root, team, who.at)
  cyAtHome = cy.at
  for (const who of [ada, bo, cy]) who.at = inTeam(who.at, team)
  project = await createProject(ada.at)
  later(MINUTE)
})
afterEach(() => root.stop())

type Fields = Parameters<typeof createTask>[4]
const make = (title: string, fields?: Fields, parent?: TaskId) =>
  createTask(ada.at, project, title, parent, fields)
const patch = (who: Person, id: string, body: object) => ok(who.at, 'PATCH', `/tasks/${id}`, body)
const give = (by: Person, id: string, to: Person | null) =>
  patch(by, id, { assigneeId: to?.id ?? null })
const whoIs = ({ id, name }: Person) => ({ id, name, avatarId: null })
const named = ({ id, name }: Person) => ({ id, name })
const seen = (who: Person, id: string) => send(who.at, 'POST', `/tasks/${id}/seen`)
const isNew = async (who: Person, id: TaskId): Promise<boolean> =>
  (await taskOf(who.at, id)).isNewToMe
const rowOf = async (id: string) =>
  (
    await root.db.execute<Record<string, unknown>>(sql`
      select assignee_id, assigned_by_id, assignee_seen_at, completed_by_id, changed_by_id,
        updated_at from tasks where id = ${id}`)
  ).rows[0]!
const handed = async (id: TaskId) =>
  (await eventsOf(root, id)).filter((e) => e.type === 'assignee_changed').map((e) => e.payload)
const leave = (who: Person) => ok(who.at, 'POST', '/teams/this/leave')

describe('the person of a task', () => {
  it('is nobody until a member is named, when it is made or later', async () => {
    const id = await make('Paint')
    expect(await taskOf(ada.at, id)).toMatchObject({ assignee: null, isNewToMe: false })
    const with_ = await make('Draw', { assigneeId: bo.id })
    expect((await taskOf(ada.at, with_)).assignee).toEqual(whoIs(bo))
    expect((await give(ada, id, cy)).assignee).toEqual(whoIs(cy))
    expect((await give(bo, id, null)).assignee).toBeNull()
  })

  it('is refused when he is not in the team, and nothing is written', async () => {
    const id = await make('Paint')
    const refused = [
      await send(ada.at, 'PATCH', `/tasks/${id}`, { title: 'Draw', assigneeId: dee.id }),
      await send(ada.at, 'POST', '/tasks', {
        projectId: project,
        title: 'New',
        assigneeId: dee.id,
      }),
    ]
    expect(refused.map((r) => r.statusCode)).toEqual([422, 422])
    expect(await taskOf(ada.at, id)).toMatchObject({ title: 'Paint', assignee: null })
    expect((await ok(ada.at, 'GET', `/tasks?projectId=${project}`)).tasks).toHaveLength(1)
  })

  it('is on the calendar with the task, on its planned day and on its due day', async () => {
    await make('Paint', {
      assigneeId: bo.id,
      scheduledOn: TOMORROW,
      dueAt: '2026-10-25T09:00:00.000Z',
    })
    await make('Draw', { scheduledOn: TOMORROW })
    const { entries } = await ok<{ entries: CalendarEntry[] }>(
      ada.at,
      'GET',
      `/tasks?view=calendar&from=${TODAY}&to=2026-10-31`,
    )
    expect(entries.map((e) => [e.title, e.kind, e.assignee, e.members])).toEqual([
      ['Draw', 'planned', null, null],
      ['Paint', 'planned', whoIs(bo), null],
      ['Paint', 'due', whoIs(bo), null],
    ])
  })

  it('is not that of its parent, nor of its subtasks', async () => {
    const parent = await make('Boss room', { assigneeId: bo.id })
    const child = await make('Draw', {}, parent)
    await give(ada, parent, cy)
    expect((await taskOf(ada.at, child)).assignee).toBeNull()
  })

  it('is told in the history with both names, and a change taken back is not', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    later(5 * MINUTE)
    await give(ada, id, cy)
    later(5 * MINUTE)
    await give(ada, id, null)
    const told = [
      { from: null, to: named(bo) },
      { from: named(bo), to: named(cy) },
      { from: named(cy), to: null },
    ]
    const timeline = async () => {
      const { entries } = await ok(ada.at, 'GET', `/timeline?type=task&id=${id}`)
      return entries
        .filter((e: any) => e.event?.type === 'assignee_changed')
        .map((e: any) => e.event.payload)
        .reverse()
    }
    expect(await timeline()).toEqual(told)
    later(1000)
    await give(ada, id, cy)
    expect(await timeline()).toEqual(told.slice(0, 2))
  })

  it('stays as it was when the task is given to him again', async () => {
    const id = await make('Paint')
    await give(ada, id, bo)
    expect((await seen(bo, id)).statusCode).toBe(204)
    const before = await rowOf(id)
    later(5 * MINUTE)
    await give(cy, id, bo)
    expect(await rowOf(id)).toEqual(before)
    expect(await handed(id)).toHaveLength(1)
  })
})

describe('a task that is new to me', () => {
  it('is one that another member gave me, and only to me', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    expect(await isNew(bo, id)).toBe(true)
    expect(await isNew(ada, id)).toBe(false)
    expect(await isNew(cy, id)).toBe(false)
  })

  it('is not one that I gave to myself', async () => {
    const id = await make('Paint', { assigneeId: ada.id })
    expect(await isNew(ada, id)).toBe(false)
    await give(bo, id, bo)
    expect(await isNew(bo, id)).toBe(false)
    expect((await rowOf(id)).assignee_seen_at).not.toBeNull()
  })

  it('is not new any more when I open it, which nobody else can do for me', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    const before = await rowOf(id)
    expect((await seen(ada, id)).statusCode).toBe(204)
    expect(await rowOf(id)).toEqual(before)
    expect((await seen(bo, id)).statusCode).toBe(204)
    expect(await isNew(bo, id)).toBe(false)
    // To look is no change, and the first time counts.
    const opened = await rowOf(id)
    expect({ ...opened, assignee_seen_at: null }).toEqual(before)
    later(MINUTE)
    await seen(bo, id)
    expect(await rowOf(id)).toEqual(opened)
  })

  it.each([
    ['plan', { scheduledOn: TOMORROW }],
    ['start', { status: 'in_progress' }],
  ])('is not new any more when I %s it, but is when another does', async (_, body) => {
    const id = await make('Paint', { assigneeId: bo.id })
    await patch(ada, id, body)
    expect(await isNew(bo, id)).toBe(true)
    await patch(ada, id, { scheduledOn: null, status: 'todo' })
    await patch(bo, id, { title: 'Paint it' })
    expect(await isNew(bo, id)).toBe(true)
    expect((await patch(bo, id, body)).isNewToMe).toBe(false)
  })

  it('is new again when it was away, but not by an Undo', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    await seen(bo, id)
    later(5 * MINUTE)
    await give(ada, id, cy)
    later(1000)
    await give(ada, id, bo)
    expect(await isNew(bo, id)).toBe(false)
    later(5 * MINUTE)
    await give(ada, id, null)
    later(5 * MINUTE)
    await give(ada, id, bo)
    expect(await isNew(bo, id)).toBe(true)
  })

  it('is new again when it comes back from one who left in between', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    await seen(bo, id)
    await give(ada, id, cy)
    await ok(ada.at, 'DELETE', `/teams/this/members/${cy.id}`)
    await addMember(root, team, cyAtHome)
    await give(ada, id, cy)
    await give(ada, id, bo)
    expect(await isNew(bo, id)).toBe(true)
  })

  it('is not found when it is not there, and is nothing for a private workspace', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    expect((await seen(dee, id)).statusCode).toBe(403)
    expect((await seen(bo, project)).statusCode).toBe(404)
  })
})

describe('who finished a task', () => {
  const doneBy = async (id: string) => (await rowOf(id)).completed_by_id

  it('is kept while it is done', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    await patch(cy, id, { status: 'done' })
    expect(await doneBy(id)).toBe(cy.id)
    later(5 * MINUTE)
    await patch(ada, id, { status: 'todo' })
    expect(await doneBy(id)).toBeNull()
    expect(await doneBy(await make('Draw', { status: 'done' }))).toBe(ada.id)
  })

  it('is who it was when a reopening is undone', async () => {
    const id = await make('Paint')
    await patch(cy, id, { status: 'done' })
    later(5 * MINUTE)
    await patch(ada, id, { status: 'todo' })
    await patch(ada, id, { status: 'done' })
    expect(await doneBy(id)).toBe(cy.id)
  })

  it('is not told of an open task, which a version without persons opened again', async () => {
    const id = await make('Paint')
    await patch(bo, id, { status: 'done' })
    await root.db.execute(sql`
      update tasks set status = 'todo', completed_at = null where id = ${id}`)
    await patch(ada, id, { status: 'done' })
    expect((await eventsOf(root, id)).at(-1)!.payload).toEqual({ from: 'todo', to: 'done' })
    expect(await rowOf(id)).toMatchObject({ completed_by_id: ada.id })
  })

  it('is, for a parent, who finished its last subtask', async () => {
    const parent = await make('Boss room')
    const child = await make('Draw', {}, parent)
    await patch(bo, child, { status: 'done' })
    expect(await doneBy(parent)).toBe(bo.id)
    await patch(ada, child, { status: 'todo' })
    expect(await doneBy(parent)).toBeNull()
  })
})

describe('the tasks of a person', () => {
  const titles = (answer: { tasks: { title: string }[] }) => answer.tasks.map((t) => t.title).sort()
  const each = ['me', 'none', 'cy'] as const
  const ask = (query: string, person: (typeof each)[number]) =>
    ok(bo.at, 'GET', `/tasks?${query}&person=${person === 'cy' ? cy.id : person}`)

  beforeEach(async () => {
    const plan = { scheduledOn: TODAY }
    await make('Bo 1', { ...plan, assigneeId: bo.id })
    await make('Cy 1', { ...plan, assigneeId: cy.id })
    await make('Nobody', plan)
    const parent = await make('Parent', { assigneeId: cy.id })
    await make('Bo 2', { ...plan, assigneeId: bo.id }, parent)
    await make('Free', plan, parent)
    await make('Bo done', { assigneeId: bo.id, status: 'done' })
  })

  it.each(['view=today', 'view=ready'])('are those of %s', async (query) => {
    expect(titles(await ask(query, 'me'))).toEqual(['Bo 1', 'Bo 2'])
    expect(titles(await ask(query, 'cy'))).toEqual(['Cy 1'])
    expect(titles(await ask(query, 'none'))).toEqual(['Free', 'Nobody'])
    expect((await ok(bo.at, 'GET', `/tasks?${query}`)).tasks).toHaveLength(5)
  })

  it('are in all tasks with what is above them, and the numbers are theirs', async () => {
    const mine = await ask('view=all', 'me')
    expect(titles(mine)).toEqual(['Bo 1', 'Bo 2', 'Parent'])
    expect(mine.total).toBe(2)
    expect(mine.projects.find((p: any) => p.projectId === project).done).toBe(1)
    // What is under a task is counted whole.
    expect(Object.values(mine.children)).toEqual([{ done: 0, counted: 2, backlog: 0 }])
    const his = await ask('view=all', 'cy')
    expect(titles(his)).toEqual(['Cy 1', 'Parent'])
    expect(his.total).toBe(1)
    expect(his.projects.find((p: any) => p.projectId === project).done).toBe(0)
    expect(titles(await ask('view=all', 'none'))).toEqual(['Free', 'Nobody', 'Parent'])
  })

  it('are in a project with what is above them', async () => {
    const query = `projectId=${project}`
    const mine = await ask(query, 'me')
    expect(titles(mine)).toEqual(['Bo 1', 'Bo 2', 'Bo done', 'Parent'])
    expect(Object.keys(mine.rollups).sort()).toEqual(mine.tasks.map((t: any) => t.id).sort())
    expect(titles(await ask(query, 'cy'))).toEqual(['Cy 1', 'Parent'])
    expect(titles(await ask(query, 'none'))).toEqual(['Free', 'Nobody', 'Parent'])
  })

  it('are none for who is not in the team', async () => {
    for (const query of ['view=today', 'view=ready', 'view=all', `projectId=${project}`])
      expect(titles(await ok(bo.at, 'GET', `/tasks?${query}&person=${dee.id}`)), query).toEqual([])
  })

  it('say whose they are in each list', async () => {
    for (const url of [`projectId=${project}`, 'view=all', 'view=today', 'view=ready', 'q=Cy']) {
      const { tasks } = await ok(bo.at, 'GET', `/tasks?${url}`)
      const his = tasks.find((t: any) => t.title === 'Cy 1')
      expect(his, url).toMatchObject({ assignee: whoIs(cy), isNewToMe: false })
      if (url === 'q=Cy') continue
      const mine = tasks.find((t: any) => t.title === 'Bo 1')
      expect(mine, url).toMatchObject({ assignee: whoIs(bo), isNewToMe: true })
    }
  })
})

describe('when the person leaves', () => {
  const left = (who: Person) => ({ from: named(who), to: null, left: true, stands: true })

  it.each(['leaves', 'is removed'])('he %s: no person, and the history says so', async (how) => {
    const open = await make('Paint', { assigneeId: bo.id })
    const done = await make('Draw', { assigneeId: bo.id })
    await patch(bo, done, { status: 'done' })
    const other = await make('Carry', { assigneeId: cy.id })
    const before = await rowOf(open)
    await (how === 'leaves' ? leave(bo) : ok(ada.at, 'DELETE', `/teams/this/members/${bo.id}`))
    for (const id of [open, done]) {
      expect(await taskOf(ada.at, id)).toMatchObject({ assignee: null, isNewToMe: false })
      expect((await handed(id)).at(-1)).toEqual(left(bo))
    }
    expect((await rowOf(done)).completed_by_id).toBe(bo.id)
    // Nobody changed the task.
    expect(await rowOf(open)).toEqual({ ...before, assignee_id: null })
    expect((await taskOf(ada.at, other)).assignee).toEqual(whoIs(cy))
    expect(await handed(other)).toHaveLength(1)
    // His leaving is not taken back by who gives the task on at once.
    await give(ada, open, cy)
    expect(await handed(open)).toHaveLength(3)
  })

  it('a restore gives the task back without him, and says it', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    const child = await make('Draw', { assigneeId: cy.id }, id)
    const gone = await remove(ada.at, `/tasks/${id}`)
    await leave(bo)
    expect(await restore(ada.at, gone)).toMatchObject({ personLeft: 'Bo' })
    expect((await taskOf(ada.at, id)).assignee).toBeNull()
    expect((await handed(id)).at(-1)).toEqual(left(bo))
    expect((await taskOf(ada.at, child)).assignee).toEqual(whoIs(cy))
    expect(await handed(child)).toHaveLength(1)
  })

  it('a restore from a copy without persons says nothing of one', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    const gone = await remove(ada.at, `/tasks/${id}`)
    await root.db.execute(sql`
      update deletions set kept = jsonb_set(kept, '{rows}', (
        select jsonb_agg(case when g ->> 'table' <> 'tasks' then g else jsonb_set(g, '{rows}', (
          select jsonb_agg(r - 'assignee_id' - 'assigned_by_id' - 'assignee_seen_at'
            - 'completed_by_id') from jsonb_array_elements(g -> 'rows') r)) end)
        from jsonb_array_elements(kept -> 'rows') g))
      where id = ${gone}`)
    await leave(bo)
    expect(await restore(ada.at, gone)).toMatchObject({ personLeft: null })
    expect(await rowOf(id)).toMatchObject({ assignee_id: null, completed_by_id: null })
    expect(await handed(id)).toHaveLength(1)
  })

  it('a restore says it of the tasks of a project in their history', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    const gone = await remove(ada.at, `/projects/${project}`)
    await leave(bo)
    expect(await restore(ada.at, gone)).toMatchObject({ type: 'project', personLeft: null })
    expect((await taskOf(ada.at, id)).assignee).toBeNull()
    expect((await handed(id)).at(-1)).toEqual(left(bo))
  })

  it('is no activity of the project', async () => {
    await make('Paint', { assigneeId: bo.id })
    const activity = async () => {
      const { projects } = await ok(ada.at, 'GET', '/tasks?view=movement')
      const { lastActivityOn, quietDays } = projects.find((p: any) => p.projectId === project)
      return { lastActivityOn, quietDays }
    }
    later(3 * 24 * 60 * MINUTE)
    await leave(bo)
    expect(await activity()).toEqual({ lastActivityOn: TODAY, quietDays: 3 })
    await give(ada, await make('Draw'), cy)
    expect(await activity()).toEqual({ lastActivityOn: '2026-10-25', quietDays: 0 })
  })

  describe('at the moment of another change', () => {
    const weekly = { kind: 'rule', rule: 'FREQ=WEEKLY' } as const
    const cal = { today: TODAY, zone: 'UTC' }
    const by = (who: Person): Actor => ({
      workspaceId: team,
      isTeam: true,
      zone: 'UTC',
      by: who.id,
      now,
    })
    /** The service takes the transaction for its database, and runs inside it. */
    const change = (tx: Tx, who: Person, id: TaskId, body: Parameters<typeof updateTask>[3]) =>
      updateTask(tx as unknown as Db, by(who), id, body, cal)
    const nextOf = async (id: TaskId) => (await taskOf(ada.at, id)).nextId as TaskId

    /** Until a request waits for a lock that the transaction of the test holds. */
    const someoneWaits = () =>
      vi.waitFor(async () => {
        const { rows } = await root.db.execute(sql`
          select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`)
        expect(rows).not.toEqual([])
      })
    /** Does `first`, lets the other request come and wait, does `then`, and commits. */
    async function against<T>(
      first: (tx: Tx) => Promise<unknown>,
      other: () => Promise<T>,
      then: (tx: Tx) => Promise<unknown> = async () => {},
    ): Promise<T> {
      const { pending } = await root.db.transaction(async (tx) => {
        await first(tx)
        const pending = other()
        pending.catch(() => {})
        await someoneWaits()
        await then(tx)
        return { pending }
      })
      return pending
    }
    const rent = () => make('Rent', { scheduledOn: TODAY, repeat: weekly, assigneeId: bo.id })

    it.each(['holds the task', 'has made the next one'])(
      'who finishes his repeating task first %s: both go through',
      async (how) => {
        const id = await rent()
        const finish = (tx: Tx) => change(tx, ada, id, { status: 'done' })
        const hold = (tx: Tx) => tx.execute(sql`select 1 from tasks where id = ${id} for update`)
        if (how === 'holds the task') await against(hold, () => leave(bo), finish)
        else await against(finish, () => leave(bo))
        const next = await nextOf(id)
        for (const task of [id, next]) {
          expect((await taskOf(ada.at, task)).assignee).toBeNull()
          expect((await handed(task)).at(-1)).toEqual(left(bo))
        }
        expect(await handed(next)).toHaveLength(1)
        expect(await rowOf(id)).toMatchObject({ completed_by_id: ada.id })
      },
    )

    it('he leaves first: who finishes his repeating task makes the next for nobody', async () => {
      const id = await rent()
      const done = await against(
        (tx) => endMembership(tx, by(bo), bo.id),
        () => send(ada.at, 'PATCH', `/tasks/${id}`, { status: 'done' }),
      )
      expect(done.statusCode).toBe(200)
      expect(done.json().assignee).toBeNull()
      expect((await handed(id)).at(-1)).toEqual(left(bo))
      const next = await nextOf(id)
      expect((await taskOf(ada.at, next)).assignee).toBeNull()
      expect(await handed(next)).toEqual([])
    })

    it('a task is given to him first: he is taken off it', async () => {
      const id = await make('Paint')
      await against(
        (tx) => change(tx, ada, id, { assigneeId: bo.id }),
        () => leave(bo),
      )
      expect((await taskOf(ada.at, id)).assignee).toBeNull()
      expect(await handed(id)).toEqual([{ from: null, to: named(bo) }, left(bo)])
    })

    it.each(['leaves', 'is removed'])(
      'who finishes a subtask of his holds it, and then wants its parent, his too: he %s',
      async (how) => {
        const parent = await make('Move', { assigneeId: bo.id })
        const id = await make('Pack', { assigneeId: bo.id }, parent)
        await against(
          (tx) => tx.execute(sql`select 1 from tasks where id = ${id} for update`),
          () =>
            how === 'leaves' ? leave(bo) : ok(ada.at, 'DELETE', `/teams/this/members/${bo.id}`),
          (tx) => change(tx, ada, id, { status: 'done' }),
        )
        for (const task of [parent, id]) {
          expect(await taskOf(ada.at, task)).toMatchObject({ status: 'done', assignee: null })
          expect((await handed(task)).at(-1)).toEqual(left(bo))
        }
      },
    )

    it('and when it is who finishes that Postgres refuses, he does not hear of it', async () => {
      const parent = await make('Move', { assigneeId: bo.id })
      const id = await make('Pack', { assigneeId: bo.id }, parent)
      const lock = (tx: Tx, task: TaskId) =>
        tx.execute(sql`select 1 from tasks where id = ${task} for no key update`)
      // As the leave locks them, with the edit in between: who waits first is looked at first.
      const done = await against(
        (tx) => lock(tx, parent),
        () => send(ada.at, 'PATCH', `/tasks/${id}`, { status: 'done' }),
        (tx) => lock(tx, id),
      )
      expect(done.statusCode).toBe(200)
      expect(await taskOf(ada.at, parent)).toMatchObject({ status: 'done' })
      const said = (await eventsOf(root, id)).filter((e) => e.type === 'status_changed')
      expect(said).toHaveLength(1)
    })

    it('he leaves first: his task is restored without him', async () => {
      const id = await make('Paint', { assigneeId: bo.id })
      const gone = await remove(ada.at, `/tasks/${id}`)
      const back = await against(
        (tx) => endMembership(tx, by(bo), bo.id),
        () => restore(ada.at, gone),
      )
      expect(back.personLeft).toBe('Bo')
      expect((await taskOf(ada.at, id)).assignee).toBeNull()
      expect((await handed(id)).at(-1)).toEqual(left(bo))
    })

    it('two give one task: the second takes it from whom the first gave it to', async () => {
      const id = await make('Paint')
      const given = await against(
        (tx) => change(tx, ada, id, { assigneeId: bo.id }),
        () => give(cy, id, cy),
      )
      expect(given.assignee).toEqual(whoIs(cy))
      expect(await handed(id)).toEqual([
        { from: null, to: named(bo) },
        { from: named(bo), to: named(cy), before: { by: ada.id, seenAt: null } },
      ])
    })

    it('he leaves first: a task cannot be given to him', async () => {
      const id = await make('Paint')
      const given = await against(
        (tx) => endMembership(tx, by(bo), bo.id),
        () => send(ada.at, 'PATCH', `/tasks/${id}`, { assigneeId: bo.id }),
      )
      expect(given.statusCode).toBe(422)
      expect((await taskOf(ada.at, id)).assignee).toBeNull()
      expect(await handed(id)).toEqual([])
    })
  })
})

describe('a restore with the person still there', () => {
  it('has all as it was', async () => {
    const id = await make('Paint', { assigneeId: bo.id })
    const before = await taskOf(bo.at, id)
    const back = await restore(ada.at, await remove(ada.at, `/tasks/${id}`))
    expect(back.personLeft).toBeNull()
    expect(await taskOf(bo.at, id)).toEqual(before)
  })
})

describe('the next of a repeating task', () => {
  const weekly = { kind: 'rule', rule: 'FREQ=WEEKLY' } as const
  const rent = () => make('Rent', { scheduledOn: TODAY, repeat: weekly, assigneeId: bo.id })
  const nextAfterSkip = async (id: TaskId) => {
    const gone = await remove(ada.at, `/tasks/${id}?series=keep`)
    const { tasks } = await ok(ada.at, 'GET', `/tasks?projectId=${project}`)
    return { gone, next: tasks[0].id as TaskId }
  }
  const isThere = async (id: TaskId) =>
    (await send(ada.at, 'GET', `/tasks/${id}`)).statusCode === 200

  it('has the same person, to whom it is not new', async () => {
    const { nextId } = await patch(ada, await rent(), { status: 'done' })
    expect(await taskOf(bo.at, nextId)).toMatchObject({ assignee: whoIs(bo), isNewToMe: false })
    expect(await rowOf(nextId)).toMatchObject({ assigned_by_id: ada.id })
    expect(await handed(nextId)).toEqual([])
  })

  it('has nobody when the one before had nobody', async () => {
    const id = await rent()
    await give(ada, id, null)
    const { nextId } = await patch(ada, id, { status: 'done' })
    expect(await rowOf(nextId)).toMatchObject({
      assignee_id: null,
      assigned_by_id: null,
      assignee_seen_at: null,
    })
  })

  it('goes when the one before is reopened or restored, if only its person left', async () => {
    const id = await rent()
    const { nextId } = await patch(ada, id, { status: 'done' })
    const skipped = await rent()
    const { gone } = await nextAfterSkip(skipped)
    await leave(bo)
    expect((await patch(ada, id, { status: 'todo' })).nextId).toBeNull()
    expect(await isThere(nextId)).toBe(false)
    expect(await restore(ada.at, gone)).toMatchObject({ repeatsNoMore: false, personLeft: 'Bo' })
  })

  it('stays when it was given to another', async () => {
    const id = await rent()
    const { gone, next } = await nextAfterSkip(id)
    await give(ada, next, cy)
    expect((await restore(ada.at, gone)).repeatsNoMore).toBe(true)
    expect((await taskOf(ada.at, next)).assignee).toEqual(whoIs(cy))

    const again = await rent()
    const { nextId } = await patch(ada, again, { status: 'done' })
    await give(ada, nextId, cy)
    expect((await patch(ada, again, { status: 'todo' })).nextId).toBe(nextId)
  })
})

describe('a private workspace', () => {
  it('has no persons, and refuses one, be it its owner', async () => {
    const own = await createProject(dee.at)
    const id = await createTask(dee.at, own, 'Paint')
    for (const assigneeId of [dee.id, bo.id]) {
      const answers = [
        await send(dee.at, 'PATCH', `/tasks/${id}`, { assigneeId }),
        await send(dee.at, 'POST', '/tasks', { projectId: own, title: 'New', assigneeId }),
      ]
      expect(answers.map((r) => r.statusCode)).toEqual([422, 422])
    }
    expect(await taskOf(dee.at, id)).toMatchObject({ assignee: null, isNewToMe: false })
    await ok(dee.at, 'PATCH', `/tasks/${id}`, { assigneeId: null })
    expect(await eventsOf(root, id)).toHaveLength(1)
  })

  it('has no task of mine, and all are nobody’s', async () => {
    const own = await createProject(dee.at)
    await createTask(dee.at, own, 'Paint', undefined, { scheduledOn: TODAY })
    for (const query of ['view=today', 'view=ready', 'view=all', `projectId=${own}`]) {
      const count = async (person: string) =>
        (await ok(dee.at, 'GET', `/tasks?${query}&person=${person}`)).tasks.length
      expect([await count('me'), await count('none')], query).toEqual([0, 1])
    }
  })

  it('answers a task as before in all other fields', async () => {
    const own = await createProject(dee.at)
    const id = await createTask(dee.at, own, 'Paint', undefined, { status: 'done' })
    expect(await taskOf(dee.at, id)).toEqual({
      id,
      projectId: own,
      parentId: null,
      title: 'Paint',
      notes: null,
      status: 'done',
      scheduledOn: null,
      dueAt: null,
      rank: expect.any(String),
      stageId: null,
      stageSince: null,
      completedAt: now.toISOString(),
      repeat: null,
      nextId: null,
      assignee: null,
      isNewToMe: false,
      madeBy: null,
      changedBy: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })
    later(MINUTE)
    await ok(dee.at, 'PATCH', `/tasks/${id}`, { status: 'todo' })
    expect((await eventsOf(root, id)).at(-1)!.payload).toEqual({
      from: 'done',
      to: 'todo',
      completedAt: new Date(START.getTime() + MINUTE).toISOString(),
    })
  })
})
