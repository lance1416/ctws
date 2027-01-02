import type { ProjectId, TaskId, UserId, WorkspaceId } from '@ctws/contracts'
import { type SQL, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { updateTask } from '../../src/modules/tasks/service'
import type { Db } from '../../src/platform/db/client'
import { createProject, createTask } from '../helpers/builders'
import { ok, remove, restore, send, taskOf } from '../helpers/deletions'
import { appWithUser, eventsOf, type Harness, secondUser } from '../helpers/harness'
import { addMember, inTeam, makeTeam, removeMember } from '../helpers/teams'

/**
 * An Undo says what its own action left. Where somebody has changed that since, it writes nothing
 * and says who it was.
 */
const TODAY = '2026-10-22'
let now: Date
type Person = { at: Harness; id: UserId }
let ada: Person
let bo: Person
let boAtHome: Harness
let root: Harness
let team: WorkspaceId
let project: ProjectId

beforeEach(async () => {
  now = new Date(`${TODAY}T09:00:00Z`)
  root = await appWithUser('ada@example.com', { clock: () => now, env: { teams: true } })
  const named = async (own: Harness, givenName: string) => {
    await ok(own, 'PATCH', '/auth/me', { givenName })
    return { at: own, id: (await ok<{ id: UserId }>(own, 'GET', '/auth/me')).id }
  }
  ada = await named(root, 'Ada')
  bo = await named(await secondUser(root, 'bo@example.com'), 'Bo')
  team = await makeTeam(root, root)
  await addMember(root, team, bo.at)
  boAtHome = bo.at
  for (const who of [ada, bo]) who.at = inTeam(who.at, team)
  project = await createProject(ada.at)
})
afterEach(() => root.stop())

/** Each change a little after the one before, and an Undo still at once. */
const later = () => (now = new Date(now.getTime() + 5_000))
const patch = (who: Person, url: string, body: object) => (later(), ok(who.at, 'PATCH', url, body))
const tryTo = (who: Person, url: string, body: object) => (
  later(),
  send(who.at, 'PATCH', url, body)
)
const anHourLater = () => (now = new Date(now.getTime() + 60 * 60_000))
const refusal = (by: string | null) => ({
  type: 'urn:ctws:problem:changed-since',
  title: `${by ?? 'This was'}${by ? ' changed this' : ' changed'} after you. Nothing was undone.`,
  status: 409,
  by,
})
const task = (id: string) => `/tasks/${id}`
const weekly = { kind: 'rule', rule: 'FREQ=WEEKLY' } as const

describe('the Undo of a change to a task', () => {
  it('of Done leaves what Bo made of it, and the next one', async () => {
    const id = await createTask(ada.at, project, 'Rent', undefined, {
      scheduledOn: TODAY,
      repeat: weekly,
    })
    const { nextId } = await patch(ada, task(id), { status: 'done' })
    await patch(bo, task(id), { status: 'cancelled' })
    const before = await eventsOf(root, id)
    const undo = await tryTo(ada, task(id), { status: 'todo', ifStill: { status: 'done' } })
    expect(undo.json()).toEqual(refusal('Bo'))
    expect(await taskOf(ada.at, id)).toMatchObject({ status: 'cancelled', nextId })
    expect((await send(ada.at, 'GET', task(nextId))).statusCode).toBe(200)
    expect(await eventsOf(root, id)).toEqual(before)
  })

  it('works when Bo changed another field, which stays', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { status: 'done' })
    await patch(bo, task(id), { title: 'Paint it', notes: 'Green' })
    const back = await patch(ada, task(id), { status: 'todo', ifStill: { status: 'done' } })
    expect(back).toMatchObject({ status: 'todo', title: 'Paint it', notes: 'Green' })
  })

  it('writes none of several fields when one of them was changed', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    const dueAt = '2026-10-30T12:00:00.000Z'
    await patch(ada, task(id), { scheduledOn: TODAY, dueAt })
    await patch(bo, task(id), { dueAt: null })
    const body = { scheduledOn: null, dueAt: null, ifStill: { scheduledOn: TODAY, dueAt } }
    expect((await tryTo(ada, task(id), body)).json()).toEqual(refusal('Bo'))
    expect(await taskOf(ada.at, id)).toMatchObject({ scheduledOn: TODAY, dueAt: null })
  })

  it.each([
    ['title', 'One', 'Two', 'Three'],
    ['scheduledOn', null, '2026-10-23', '2026-10-24'],
    ['dueAt', null, '2026-10-23T12:00:00.000Z', '2026-10-24T12:00:00.000Z'],
    // The log does not say who changed it.
    ['repeat', null, weekly, { kind: 'rule', rule: 'FREQ=DAILY' }, null],
  ])(
    'compares %s, by Bo, and is not stopped by its own',
    async (field, was, mine, his, by: string | null = 'Bo') => {
      const id = await createTask(ada.at, project, 'One', undefined, {
        ...(field === 'repeat' ? { scheduledOn: TODAY } : {}),
      })
      const undo = { [field]: was, ifStill: { [field]: mine } }
      await patch(ada, task(id), { [field]: mine })
      expect((await patch(ada, task(id), undo))[field]).toEqual(was)
      await patch(ada, task(id), { [field]: mine })
      await patch(bo, task(id), { [field]: his })
      expect((await tryTo(ada, task(id), undo)).json()).toEqual(refusal(by))
      expect(await taskOf(ada.at, id)).toMatchObject({ [field]: his })
    },
  )

  it('names Bo and not himself when he has changed something else after that', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { status: 'done' })
    await patch(bo, task(id), { status: 'cancelled' })
    await patch(ada, task(id), { title: 'Paint it' })
    const undo = await tryTo(ada, task(id), { status: 'todo', ifStill: { status: 'done' } })
    expect(undo.json()).toEqual(refusal('Bo'))
  })

  it('sent again after its answer was lost, is answered as the first time', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { status: 'done' })
    const undo = { status: 'todo', ifStill: { status: 'done' } }
    await patch(ada, task(id), undo)
    const before = await eventsOf(root, id)
    expect(await patch(ada, task(id), undo)).toMatchObject({ status: 'todo' })
    expect(await eventsOf(root, id)).toEqual(before)
  })

  it('names Bo for the field he changed, though the person has changed another himself', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    const dueAt = '2026-10-30T12:00:00.000Z'
    await patch(ada, task(id), { scheduledOn: TODAY, dueAt })
    await patch(bo, task(id), { dueAt: null })
    await patch(ada, task(id), { scheduledOn: '2026-10-23' })
    const body = { scheduledOn: null, dueAt: null, ifStill: { scheduledOn: TODAY, dueAt } }
    expect((await tryTo(ada, task(id), body)).json()).toEqual(refusal('Bo'))
  })

  // A known limit: the values are as the action left them, though it is Bo who made them so again.
  it('goes through when Bo has changed it and changed it back', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { status: 'done' })
    await patch(bo, task(id), { status: 'todo' })
    anHourLater()
    await patch(bo, task(id), { status: 'done' })
    const undo = { status: 'todo', ifStill: { status: 'done' } }
    expect(await patch(ada, task(id), undo)).toMatchObject({ status: 'todo' })
  })

  it('waits for a change of Bo that is under way, and then leaves it', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { status: 'done' })
    later()
    const { pending } = await root.db.transaction(async (tx) => {
      const by = { workspaceId: team, isTeam: true, zone: 'UTC', by: bo.id, now } as const
      const cal = { today: TODAY, zone: 'UTC' }
      await updateTask(tx as unknown as Db, by, id, { status: 'cancelled' }, cal)
      const pending = tryTo(ada, task(id), { status: 'todo', ifStill: { status: 'done' } })
      pending.catch(() => {})
      await vi.waitFor(async () => {
        const { rows } = await root.db.execute(sql`
          select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`)
        expect(rows).not.toEqual([])
      })
      return { pending }
    })
    expect((await pending).json()).toEqual(refusal('Bo'))
    expect(await taskOf(ada.at, id)).toMatchObject({ status: 'cancelled' })
  })

  it('names nobody when it was he who changed it since', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { status: 'done' })
    await patch(ada, task(id), { status: 'cancelled' })
    const undo = await tryTo(ada, task(id), { status: 'todo', ifStill: { status: 'done' } })
    expect(undo.json()).toEqual(refusal(null))
  })

  it('of a person puts back who it was, unless Bo gave it on', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    const undo = { assigneeId: null, ifStill: { assigneeId: bo.id } }
    await patch(ada, task(id), { assigneeId: bo.id })
    await patch(bo, task(id), { assigneeId: ada.id })
    expect((await tryTo(ada, task(id), undo)).json()).toEqual(refusal('Bo'))
    await patch(ada, task(id), { assigneeId: bo.id })
    expect((await patch(ada, task(id), undo)).assignee).toBeNull()
  })
})

describe('the Undo of a move', () => {
  let other: ProjectId
  let id: TaskId
  let first: TaskId
  const back = () => ({
    projectId: project,
    parentId: null,
    ifStill: { projectId: other, parentId: null, stageId: null },
  })
  beforeEach(async () => {
    other = await createProject(ada.at, 'Other')
    first = await createTask(ada.at, other, 'First')
    id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { projectId: other, parentId: null })
  })

  it('goes back though Bo has put it in another order', async () => {
    await patch(bo, task(id), { projectId: other, parentId: null, beforeId: first })
    expect(await patch(ada, task(id), back())).toMatchObject({ projectId: project })
  })

  it('stays under the parent that Bo gave it', async () => {
    await patch(bo, task(id), { projectId: other, parentId: first })
    expect((await tryTo(ada, task(id), back())).json()).toEqual(refusal('Bo'))
    expect(await taskOf(ada.at, id)).toMatchObject({ projectId: other, parentId: first })
  })

  it('stays at the stage that Bo gave it', async () => {
    const { stages } = await ok(ada.at, 'PUT', `/projects/${other}/stages`, {
      stages: [{ name: 'Applied' }],
    })
    await patch(bo, task(id), { stageId: stages[0].id })
    expect((await tryTo(ada, task(id), back())).json()).toEqual(refusal('Bo'))
    expect(await taskOf(ada.at, id)).toMatchObject({ projectId: other, stageId: stages[0].id })
  })

  it('sent again after its answer was lost, is answered as the first time, with its stage', async () => {
    const { stages } = await ok(ada.at, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: 'Chosen' }],
    })
    const staged = await createTask(ada.at, project, 'Sweep')
    await patch(ada, task(staged), { stageId: stages[0].id })
    await patch(ada, task(staged), { projectId: other, parentId: null })
    for (let n = 0; n < 2; n++)
      expect(await patch(ada, task(staged), back()), `${n}`).toMatchObject({
        projectId: project,
        stageId: stages[0].id,
      })
  })

  it('names Bo where his move took the stage away', async () => {
    const { stages } = await ok(ada.at, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: 'Chosen' }],
    })
    await patch(ada, task(id), { projectId: project, parentId: null })
    await patch(ada, task(id), { stageId: stages[0].id })
    await patch(bo, task(id), { projectId: other, parentId: null })
    const undo = { stageId: null, ifStill: { stageId: stages[0].id } }
    await patch(ada, task(id), { title: 'Paint it' })
    expect((await tryTo(ada, task(id), undo)).json()).toEqual(refusal('Bo'))
  })

  it.each(['deleted', 'moved'])('goes last where Bo has %s the one it stood by', async (how) => {
    const [next, last] = [
      await createTask(ada.at, project, 'Next'),
      await createTask(ada.at, project, 'Last'),
    ]
    if (how === 'deleted') await remove(bo.at, task(next))
    else await patch(bo, task(next), { projectId: other, parentId: null })
    const body = { ...back(), beforeId: next }
    const { rank } = await patch(ada, task(id), body)
    expect(rank > (await taskOf(ada.at, last)).rank).toBe(true)
    // Any other move still says where it goes.
    const { ifStill: _, ...plain } = body
    expect((await tryTo(ada, task(id), plain)).statusCode).toBe(422)
  })
})

describe('an Undo is not stopped by what Bo did before the action', () => {
  let other: ProjectId
  const stageOf = async (name: string): Promise<string> =>
    (await ok(ada.at, 'PUT', `/projects/${project}/stages`, { stages: [{ name }] })).stages[0].id
  beforeEach(async () => {
    other = await createProject(ada.at, 'Other')
  })

  it('who had set the stage of a task that is then moved under another', async () => {
    const stageId = await stageOf('Chosen')
    const over = await createTask(ada.at, project, 'House')
    const id = await createTask(ada.at, project, 'Paint')
    await patch(bo, task(id), { stageId })
    anHourLater()
    await patch(ada, task(id), { projectId: project, parentId: over })
    const ifStill = { projectId: project, parentId: over, stageId }
    const back = await patch(ada, task(id), { projectId: project, parentId: null, ifStill })
    expect(back).toMatchObject({ parentId: null, stageId })
  })

  it('who had moved a task that is then put in another order', async () => {
    const over = await createTask(ada.at, project, 'House')
    const id = await createTask(ada.at, project, 'Paint', over)
    await patch(bo, task(id), { projectId: project, parentId: null })
    anHourLater()
    const at = { projectId: project, parentId: null }
    await patch(ada, task(id), { ...at, beforeId: over })
    const ifStill = { ...at, stageId: null }
    const { rank } = await patch(ada, task(id), { ...at, afterId: over, ifStill })
    expect(rank > (await taskOf(ada.at, over)).rank).toBe(true)
  })

  it('who had put back the status of a task that then gets its first subtask', async () => {
    const id = await createTask(ada.at, project, 'Paint', undefined, { scheduledOn: TODAY })
    await patch(bo, task(id), { status: 'in_progress' })
    anHourLater()
    await patch(bo, task(id), { status: 'todo' })
    anHourLater()
    const under = await createTask(ada.at, project, 'Buy paint', id)
    expect(await taskOf(ada.at, id)).toMatchObject({ scheduledOn: null })
    await remove(ada.at, task(under))
    const ifStill = { status: 'todo', scheduledOn: null }
    const back = await patch(ada, task(id), { scheduledOn: TODAY, ifStill })
    expect(back).toMatchObject({ scheduledOn: TODAY })
  })

  it('who had set the stage of a subtask whose parent then goes to another project', async () => {
    const stageId = await stageOf('Chosen')
    const over = await createTask(ada.at, project, 'House')
    const id = await createTask(ada.at, project, 'Paint', over)
    await patch(bo, task(id), { stageId })
    anHourLater()
    await patch(ada, task(over), { projectId: other, parentId: null })
    expect(await taskOf(ada.at, id)).toMatchObject({ projectId: other, stageId: null })
    now = new Date(now.getTime() + 2 * 60_000)
    const ifStill = { projectId: other, parentId: null, stageId: null }
    await patch(ada, task(over), { projectId: project, parentId: null, ifStill })
    const back = await patch(ada, task(id), { stageId, ifStill: { stageId: null } })
    expect(back).toMatchObject({ projectId: project, stageId })
  })

  it('who had finished a task that is then reopened and finished', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(bo, task(id), { status: 'done' })
    anHourLater()
    await patch(ada, task(id), { status: 'todo' })
    await patch(ada, task(id), { status: 'done' })
    const undo = { status: 'todo', ifStill: { status: 'done' } }
    expect(await patch(ada, task(id), undo)).toMatchObject({ status: 'todo' })
  })
})

describe('the Undo of a new subtask', () => {
  const unless = (id: string) => `/tasks/${id}?series=stop&untouched=true`
  it('takes it away', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    await patch(ada, task(id), { title: 'Paint it' })
    expect((await send(ada.at, 'DELETE', unless(id))).statusCode).toBe(200)
  })

  it('takes it away when all that has happened since is that its person left', async () => {
    const id = await createTask(ada.at, project, 'Paint', undefined, { assigneeId: bo.id })
    await createTask(ada.at, project, 'Buy paint', id, { assigneeId: bo.id })
    later()
    await ok(bo.at, 'POST', '/teams/this/leave')
    expect((await send(ada.at, 'DELETE', unless(id))).statusCode).toBe(200)
  })

  it.each(['set how it repeats', 'changed one two levels down'])(
    'leaves it too when Bo has %s',
    async (what) => {
      const id = await createTask(ada.at, project, 'Paint', undefined, { scheduledOn: TODAY })
      const under =
        what === 'set how it repeats' ? id : await createTask(ada.at, project, 'Buy', id)
      later()
      if (under === id) await patch(bo, task(id), { repeat: weekly })
      else {
        const shop = await createTask(ada.at, project, 'Look for a shop', under)
        await patch(bo, task(shop), { title: 'Look for two' })
      }
      expect((await send(ada.at, 'DELETE', unless(id))).json()).toEqual(refusal('Bo'))
      expect((await taskOf(ada.at, id)).id).toBe(id)
    },
  )

  it.each(['changed it', 'put a task under it'])('leaves it when Bo has %s', async (what) => {
    const id = await createTask(ada.at, project, 'Paint')
    later()
    if (what === 'changed it') await patch(bo, task(id), { title: 'Paint it' })
    else await createTask(bo.at, project, 'Buy paint', id)
    await patch(ada, task(id), { notes: 'Green' })
    expect((await send(ada.at, 'DELETE', unless(id))).json()).toEqual(refusal('Bo'))
    expect((await taskOf(ada.at, id)).id).toBe(id)
  })
})

describe('the Undo of a delete', () => {
  it('changes nothing once Bo has restored the task and changed it', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    const gone = await remove(ada.at, task(id))
    await restore(bo.at, gone)
    await patch(bo, task(id), { title: 'Paint it', status: 'in_progress' })
    const before = await taskOf(ada.at, id)
    const events = await eventsOf(root, id)
    await restore(ada.at, gone)
    expect(await taskOf(ada.at, id)).toEqual(before)
    expect(await eventsOf(root, id)).toEqual(events)
  })
})

describe('the Undo of a change to a project', () => {
  const url = () => `/projects/${project}`
  it.each([
    ['name', 'One', 'Two', 'Three'],
    ['color', 'teal', 'blue', 'red'],
    ['initials', 'AA', 'BB', 'CC'],
    ['purpose', null, 'To move', 'To stay'],
    ['endDate', null, '2026-11-01', '2026-12-01'],
    ['archived', false, true, false],
  ])('compares %s', async (field, was, mine, his) => {
    await patch(ada, url(), { [field]: was })
    const undo = { [field]: was, ifStill: { [field]: mine } }
    await patch(ada, url(), { [field]: mine })
    await patch(ada, url(), undo)
    await patch(ada, url(), { [field]: mine })
    await patch(bo, url(), { [field]: his })
    const before = await ok(ada.at, 'GET', url())
    expect((await tryTo(ada, url(), undo)).json()).toEqual(refusal('Bo'))
    expect(await ok(ada.at, 'GET', url())).toEqual(before)
  })
})

describe('the Undo of a change to a meeting', () => {
  const FIRST = '2026-10-26T09:00'
  const THIRD = '2026-11-09T09:00'
  let id: string
  const url = () => `/meetings/${id}`
  const on = (date: string) => `${url()}/occurrences/${date}`
  const make = async (rrule: string | null, members?: unknown) => {
    const made = await ok(ada.at, 'POST', '/meetings', {
      title: 'Standup',
      startsLocal: FIRST,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      rrule,
      ...(members ? { members } : {}),
    })
    id = made.meetingId
  }
  const seriesNow = () => ok(ada.at, 'GET', url())

  it.each([
    ['title', 'Standup', 'Two', 'Three'],
    ['location', null, 'Room 1', 'Room 2'],
    // The log does not say who changed these.
    ['note', null, 'Bring tea', 'Bring milk', null],
    ['durationMinutes', 30, 45, 60, null],
  ])('compares %s', async (field, was, mine, his, by: string | null = 'Bo') => {
    await make('FREQ=WEEKLY')
    const undo = { [field]: was, ifStill: { [field]: mine } }
    await patch(ada, url(), { [field]: mine })
    await patch(ada, url(), undo)
    await patch(ada, url(), { [field]: mine })
    await patch(bo, url(), { [field]: his })
    expect((await tryTo(ada, url(), undo)).json()).toEqual(refusal(by))
    expect(await seriesNow()).toMatchObject({ [field]: his })
  })

  it('compares when one date is, and when a date of the series is that an edit names', async () => {
    await make('FREQ=WEEKLY')
    const [mine, his] = ['2026-11-09T10:00', '2026-11-09T11:00']
    const undo = { startsLocal: THIRD, ifStill: { startsLocal: mine } }
    await patch(ada, on(THIRD), { startsLocal: mine })
    expect((await patch(ada, on(THIRD), undo)).startsLocal).toBe(THIRD)
    await patch(ada, on(THIRD), { startsLocal: mine })
    await patch(bo, on(THIRD), { startsLocal: his })
    for (const [where, body] of [
      [on(THIRD), undo],
      [url(), { ...undo, at: THIRD }],
    ] as const)
      expect((await tryTo(ada, where, body)).json()).toEqual(refusal(null))
    expect((await ok(ada.at, 'GET', on(THIRD))).startsLocal).toBe(his)
  })

  it('puts back its members without who has left since', async () => {
    await make(null, [ada.id, bo.id])
    await patch(ada, url(), { members: [ada.id] })
    await removeMember(root, team, boAtHome)
    const undo = { members: [ada.id, bo.id], ifStill: { members: [ada.id] } }
    expect((await patch(ada, url(), undo)).members).toMatchObject({
      wholeTeam: false,
      people: [{ id: ada.id }],
    })
  })

  it('does not take for a change of Bo that he has left', async () => {
    await make(null)
    await patch(ada, url(), { members: [ada.id, bo.id] })
    await removeMember(root, team, boAtHome)
    const undo = { members: 'team', ifStill: { members: [ada.id, bo.id] } }
    expect((await patch(ada, url(), undo)).members.wholeTeam).toBe(true)
  })

  it('leaves the members that Bo chose', async () => {
    await make(null)
    await patch(ada, url(), { members: [ada.id] })
    await patch(bo, url(), { members: [bo.id] })
    const undo = { members: 'team', ifStill: { members: [ada.id] } }
    expect((await tryTo(ada, url(), undo)).json()).toEqual(refusal('Bo'))
  })

  it('of a series moved whole is of who moved it, and says who changed it since', async () => {
    await make('FREQ=WEEKLY')
    const moved = { startsLocal: '2026-10-26T10:00' }
    const { change } = await patch(ada, url(), moved)
    const undo = (who: Person) => send(who.at, 'POST', `${url()}/undo`, { change })
    expect((await undo(bo)).statusCode).toBe(404)
    await patch(bo, url(), { durationMinutes: 60 })
    expect((await undo(ada)).json()).toEqual(refusal('Bo'))
    await patch(bo, url(), { durationMinutes: 30 })
    expect((await undo(ada)).statusCode).toBe(200)
  })

  it('of a split is of who split it, and says who changed either part since', async () => {
    await make('FREQ=WEEKLY')
    later()
    const part = await ok(ada.at, 'POST', `${url()}/successors`, { from: THIRD, title: 'Two' })
    const undo = (who: Person) => send(who.at, 'POST', `/meetings/${part.meetingId}/rejoin`)
    expect((await undo(bo)).statusCode).toBe(404)
    await patch(bo, url(), { location: 'Room 1' })
    expect((await undo(ada)).json()).toEqual(refusal('Bo'))
    expect((await send(ada.at, 'GET', `/meetings/${part.meetingId}`)).statusCode).toBe(200)
  })
})

describe('after a version before has written, which says nobody', () => {
  /** As that version writes: who changed it before stays there. */
  const before = async (table: 'tasks' | 'meetings', id: string, set: SQL) => {
    later()
    await root.db.execute(sql`
      update ${sql.identifier(table)} set ${set}, updated_at = ${now.toISOString()}
      where id = ${id}`)
  }

  it('its change is not taken for the Undo sent again', async () => {
    const id = await createTask(ada.at, project, 'Paint', undefined, { scheduledOn: TODAY })
    await patch(ada, task(id), { repeat: weekly })
    await before('tasks', id, sql`repeat = null`)
    const undo = { repeat: null, ifStill: { repeat: weekly } }
    expect((await tryTo(ada, task(id), undo)).json()).toEqual(refusal(null))
  })

  it.each(['moved whole', 'split'])('a series %s is not said to be changed by Bo', async (how) => {
    const body = {
      title: 'Standup',
      startsLocal: '2026-10-26T09:00',
      timeZone: 'Europe/London',
      durationMinutes: 30,
      rrule: 'FREQ=WEEKLY',
    }
    const { meetingId } = await ok(ada.at, 'POST', '/meetings', body)
    const url = `/meetings/${meetingId}`
    later()
    const undo = async () => {
      if (how === 'split') {
        const from = '2026-11-09T09:00'
        const part = await ok(ada.at, 'POST', `${url}/successors`, { from, title: 'Two' })
        return () => send(ada.at, 'POST', `/meetings/${part.meetingId}/rejoin`)
      }
      const { change } = await ok(ada.at, 'PATCH', url, { startsLocal: '2026-10-26T10:00' })
      return () => send(ada.at, 'POST', `${url}/undo`, { change })
    }
    const back = await undo()
    await patch(bo, url, { durationMinutes: 60 })
    expect((await back()).json()).toEqual(refusal('Bo'))
    await before('meetings', meetingId, sql`duration_minutes = 45`)
    const refused = await back()
    expect([refused.statusCode, refused.json().by]).toEqual([409, undefined])
  })
})

describe('the Undo of why two things are connected', () => {
  let a: { type: 'task'; id: string }
  let b: { type: 'task'; id: string }
  beforeEach(async () => {
    a = { type: 'task', id: await createTask(ada.at, project, 'Paint') }
    b = { type: 'task', id: await createTask(ada.at, project, 'Order') }
  })
  type Steps = { undo: { do: string; relationId: string }[] }
  const connect = (who: Person, why?: string): Promise<Steps> => (
    later(),
    ok(who.at, 'POST', '/connections', { from: a, to: b, as: 'link', ...(why ? { why } : {}) })
  )
  const undo = (who: Person, steps: object[]) => (
    later(),
    send(who.at, 'POST', '/connections/undo', { steps })
  )
  const said = (who: Person, id: string, note: string | null) =>
    patch(who, `/relations/${id}`, { note })
  /** What the line says now; undefined where the two are not connected. */
  const line = async () => {
    const at = `type=task&id=${a.id}&withType=task&withId=${b.id}`
    const { reasons } = await ok<{ reasons: { how: string; note: string | null }[] }>(
      ada.at,
      'GET',
      `/connections/pair?${at}`,
    )
    return reasons.find((r) => r.how === 'linked')?.note
  }
  const relation = async (why?: string) => (await connect(ada, why)).undo[0]!.relationId

  it('puts back the line there was, unless Bo has written another', async () => {
    const relationId = await relation('Same colour')
    await said(ada, relationId, 'Same wall')
    const back = { do: 'why', relationId, note: 'Same colour', ifStill: { note: 'Same wall' } }
    expect((await undo(ada, [back])).statusCode).toBe(204)
    expect(await line()).toBe('Same colour')
    // Its answer was lost, and it is sent again.
    expect((await undo(ada, [back])).statusCode).toBe(204)

    await said(ada, relationId, 'Same wall')
    await said(bo, relationId, 'Same day')
    expect((await undo(ada, [back])).json()).toEqual(refusal('Bo'))
    expect(await line()).toBe('Same day')
  })

  it('leaves a line that Bo took away, and names nobody when it was he himself', async () => {
    const relationId = await relation('Same colour')
    await said(ada, relationId, 'Same wall')
    const back = { do: 'why', relationId, note: 'Same colour', ifStill: { note: 'Same wall' } }
    await said(bo, relationId, null)
    expect((await undo(ada, [back])).json()).toEqual(refusal('Bo'))
    expect(await line()).toBeNull()
    await said(ada, relationId, 'Same day')
    expect((await undo(ada, [back])).json()).toEqual(refusal(null))
  })

  it('of a connect that wrote over the line there was does the same', async () => {
    await connect(ada, 'Same colour')
    const first = await connect(ada, 'Same wall')
    expect((await undo(ada, first.undo)).statusCode).toBe(204)
    expect(await line()).toBe('Same colour')
    const again = await connect(ada, 'Same wall')
    await connect(bo, 'Same day')
    expect((await undo(ada, again.undo)).json()).toEqual(refusal('Bo'))
    expect(await line()).toBe('Same day')
  })

  it('of a connect does not take away what Bo wrote on it', async () => {
    const made = await connect(ada)
    await said(bo, made.undo[0]!.relationId, 'Same day')
    expect((await undo(ada, made.undo)).json()).toEqual(refusal('Bo'))
    expect(await line()).toBe('Same day')
    await said(bo, made.undo[0]!.relationId, null)
    expect((await undo(ada, made.undo)).statusCode).toBe(204)
    expect(await line()).toBeUndefined()
  })

  it('has the steps of before in the private workspace', async () => {
    const own = root
    const inbox = await createProject(own)
    const [from, to] = [await createTask(own, inbox, 'One'), await createTask(own, inbox, 'Two')]
    const ends = { from: { type: 'task', id: from }, to: { type: 'task', id: to }, as: 'link' }
    const made = await ok<Steps>(own, 'POST', '/connections', ends)
    const { relationId } = made.undo[0]!
    expect(made.undo).toEqual([{ do: 'unlink', relationId }])
    const over = await ok<Steps>(own, 'POST', '/connections', { ...ends, why: 'Same day' })
    expect(over.undo).toEqual([{ do: 'why', relationId, note: null }])
  })
})

describe('a change in a team says what it replaced, for its Undo', () => {
  it('of each field that it names, though the page showed another value', async () => {
    const id = await createTask(ada.at, project, 'Paint')
    const dueAt = '2026-10-30T12:00:00.000Z'
    await patch(bo, task(id), { status: 'in_progress', assigneeId: bo.id, dueAt })
    const body = { status: 'done', assigneeId: ada.id, dueAt: null }
    expect((await patch(ada, task(id), body)).replaced).toEqual({
      status: 'in_progress',
      assigneeId: bo.id,
      dueAt,
    })
    const undo = { status: 'in_progress', ifStill: { status: 'done' } }
    expect(await patch(ada, task(id), undo)).not.toHaveProperty('replaced')
    expect(await patch(ada, task(id), { notes: 'Green' })).not.toHaveProperty('replaced')
  })

  it('of a move, where it was, the one after it and the stages it took', async () => {
    const other = await createProject(ada.at, 'Other')
    const third = await createProject(ada.at, 'Third')
    const { stages } = await ok(ada.at, 'PUT', `/projects/${other}/stages`, {
      stages: [{ name: 'Chosen' }],
    })
    const stageId = stages[0].id
    const id = await createTask(ada.at, project, 'House')
    const under = await createTask(ada.at, project, 'Paint', id)
    const next = await createTask(ada.at, other, 'Next')
    await patch(bo, task(id), { projectId: other, parentId: null, beforeId: next })
    await patch(bo, task(under), { stageId })
    const at = { projectId: other, parentId: null }
    const away = await patch(ada, task(id), { projectId: third, parentId: null })
    expect(away.replaced).toEqual({ ...at, beforeId: next, stages: [{ id: under, stageId }] })
    const last = await patch(ada, task(next), { projectId: third, parentId: null })
    expect(last.replaced).toEqual({ ...at, beforeId: null })
  })

  it('of the first subtask, moved or made, what its parent was', async () => {
    const own = { scheduledOn: TODAY, status: 'in_progress' } as const
    const first = await createTask(ada.at, project, 'House', undefined, own)
    const id = await createTask(ada.at, project, 'Paint')
    const second = await createTask(ada.at, project, 'Garden', undefined, own)
    const under = (parentId: string) => ({ projectId: project, parentId })
    const moved = await patch(ada, task(id), under(first))
    expect(moved.replaced.parent).toEqual({ id: first, ...own })
    const made = await ok(ada.at, 'POST', '/tasks', { title: 'Dig', ...under(second) })
    expect(made.replaced).toEqual({ parent: { id: second, ...own } })
    const again = await ok(ada.at, 'POST', '/tasks', { title: 'Sow', ...under(second) })
    expect(again).not.toHaveProperty('replaced')
  })

  it('of a project, and of the line of why two things are connected', async () => {
    await patch(bo, `/projects/${project}`, { purpose: 'A quiet room', color: 'teal' })
    const body = { purpose: 'A loud room', archived: true }
    const { replaced } = await patch(ada, `/projects/${project}`, body)
    expect(replaced).toEqual({ purpose: 'A quiet room', archived: false })
    await patch(ada, `/projects/${project}`, { archived: false })

    const [from, to] = [
      { type: 'task', id: await createTask(ada.at, project, 'One') },
      { type: 'task', id: await createTask(ada.at, project, 'Two') },
    ]
    const ends = { from, to, as: 'link', why: 'Same day' }
    const made = await ok(bo.at, 'POST', '/connections', ends)
    const url = `/relations/${made.undo[0].relationId}`
    expect((await patch(ada, url, { note: 'Same wall' })).replaced).toEqual({ note: 'Same day' })
  })

  it('of a meeting, of one date of it and of its members', async () => {
    const first = '2026-10-26T09:00'
    const second = '2026-11-02T09:00'
    const { meetingId } = await ok(ada.at, 'POST', '/meetings', {
      title: 'Standup',
      startsLocal: first,
      timeZone: 'Europe/London',
      durationMinutes: 30,
      rrule: 'FREQ=WEEKLY',
    })
    const url = `/meetings/${meetingId}`
    await patch(bo, url, { title: 'Daily', members: [bo.id] })
    const body = { title: 'Early', members: [ada.id] }
    const named = await patch(ada, url, body)
    expect(named.replaced).toEqual({ title: 'Daily', members: [bo.id] })
    // Of the series, whatever date the change names.
    const moved = await patch(ada, url, { startsLocal: '2026-11-02T10:00', at: second })
    expect(moved.replaced).toMatchObject({ startsLocal: first, rrule: 'FREQ=WEEKLY' })

    const one = `${url}/occurrences/${moved.startsLocal}`
    await patch(bo, one, { startsLocal: '2026-10-26T12:00' })
    const last = await patch(ada, one, { startsLocal: '2026-10-26T14:00' })
    expect(last.replaced).toEqual({ startsLocal: '2026-10-26T12:00' })
    const whole = { from: moved.startsLocal, title: 'Late' }
    const all = await ok(ada.at, 'POST', `${url}/successors`, whole)
    expect(all.replaced).toEqual({ title: 'Early' })
  })

  it('and a private workspace says nothing of it', async () => {
    const inbox = await createProject(root, 'Own')
    const over = await createTask(root, inbox, 'House', undefined, { scheduledOn: TODAY })
    const id = await createTask(root, inbox, 'Paint')
    const meeting = await ok(root, 'POST', '/meetings', {
      title: 'Standup',
      startsLocal: '2026-10-26T09:00',
      timeZone: 'Europe/London',
      durationMinutes: 30,
    })
    const answers = [
      await ok(root, 'PATCH', task(id), { status: 'done' }),
      await ok(root, 'PATCH', task(id), { projectId: inbox, parentId: over }),
      await ok(root, 'PATCH', `/projects/${inbox}`, { purpose: 'Mine' }),
      await ok(root, 'PATCH', `/meetings/${meeting.meetingId}`, { title: 'Early' }),
    ]
    for (const answer of answers) expect(answer).not.toHaveProperty('replaced')
  })
})

describe('opening a repeating task again says whose change keeps the next one', () => {
  const finished = async (who: Person) => {
    const more = { scheduledOn: TODAY, repeat: weekly }
    const id = await createTask(who.at, project, 'Rent', undefined, more)
    const { nextId } = await patch(who, task(id), { status: 'done' })
    return { id, next: nextId as string }
  }
  const undo = { status: 'todo', ifStill: { status: 'done' } }

  it('with the name of Bo, and nothing when it goes', async () => {
    const { id, next } = await finished(ada)
    await patch(bo, task(next), { title: 'Rent and water' })
    expect((await patch(ada, task(id), undo)).nextKept).toEqual({ by: 'Bo' })
    const other = await finished(ada)
    const back = await patch(ada, task(other.id), undo)
    expect(back).toMatchObject({ status: 'todo', nextId: null })
    expect(back).not.toHaveProperty('nextKept')
  })

  it('and not when it is the person who changed it, or in a private workspace', async () => {
    const { id, next } = await finished(ada)
    await patch(ada, task(next), { title: 'Rent and water' })
    expect(await patch(ada, task(id), undo)).not.toHaveProperty('nextKept')
    const inbox = await createProject(root, 'Own')
    const more = { scheduledOn: TODAY, repeat: weekly }
    const own = await createTask(root, inbox, 'Rent', undefined, more)
    const { nextId } = await ok(root, 'PATCH', task(own), { status: 'done' })
    await ok(root, 'PATCH', task(nextId), { title: 'Rent and water' })
    const back = await ok(root, 'PATCH', task(own), { status: 'todo' })
    expect(back.nextId).toBe(nextId)
    expect(back).not.toHaveProperty('nextKept')
  })
})
