import { type ConnectionReason, OBJECT_TYPES, type ObjectType } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createReading,
  createTask,
} from '../helpers/builders'
import {
  connect,
  connections,
  disconnect,
  type End,
  made,
  rowOf,
  tryPost,
  undo,
} from '../helpers/connections'
import { type Harness, secondUser, setupWith } from '../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const NOW = new Date('2026-06-10T12:00:00Z')
const setup = () => setupWith(cleanups, undefined, { clock: () => NOW })

const message = (ctx: Harness, fields: object = {}) =>
  made(ctx, '/api/v1/communication', {
    direction: 'received',
    channel: 'message',
    occurredAt: '2026-06-09T09:00:00Z',
    parties: [{ type: 'address', address: 'nobody@example.com' }],
    ...fields,
  })
const note = (ctx: Harness, fields: object = {}) =>
  made(ctx, '/api/v1/notes', { body: 'words', ...fields })

async function patch(
  ctx: Harness,
  url: string,
  payload: object,
  method: 'PATCH' | 'PUT' = 'PATCH',
) {
  const res = await ctx.app.inject({ method, url, headers: ctx.authed, payload })
  expect(res.statusCode, res.body).toBeLessThan(300)
}

/** One new thing of a kind, with nothing it is connected to but a task's project. */
async function thing(ctx: Harness, type: ObjectType, home: End, name: string): Promise<End> {
  const make: Record<ObjectType, () => Promise<string>> = {
    task: () => createTask(ctx, home.id as never, name),
    project: () => createProject(ctx, name),
    person: async () => (await createPerson(ctx, { name })).id,
    organisation: async () => (await createOrganisation(ctx, { name })).id,
    meeting: async () => (await createMeeting(ctx, { title: name })).meetingId,
    communication: () => message(ctx, { subject: name }),
    reading: async () => (await createReading(ctx, { kind: 'book', title: name })).id,
    note: () => note(ctx, { title: name }),
  }
  return { type, id: await make[type]() }
}

const how = (reasons: readonly ConnectionReason[] | undefined) =>
  reasons?.map((r) => (r.how === 'field' ? r.field : r.how)) ?? []

const PAIRS = OBJECT_TYPES.flatMap((a, i) => OBJECT_TYPES.slice(i).map((b) => [a, b] as const))

describe('every pair of kinds', () => {
  it('is linked, and shows from both sides with why', async () => {
    expect(PAIRS).toHaveLength(36)
    const ctx = await setup()
    const home: End = { type: 'project', id: await createProject(ctx, 'Home') }
    const [one, two] = await Promise.all(
      ['One', 'Two'].map(async (name) => {
        const all = new Map<ObjectType, End>()
        for (const type of OBJECT_TYPES) all.set(type, await thing(ctx, type, home, name))
        return all
      }),
    )
    for (const [a, b] of PAIRS) {
      const [from, to] = [one!.get(a)!, two!.get(b)!]
      const why = `${a} and ${b}`
      const made = await connect(ctx, { from, to, as: 'link', why })
      expect(made.already, why).toBe(false)
      for (const [of, far] of [
        [from, to],
        [to, from],
      ] as const) {
        const row = await rowOf(ctx, of, far)
        expect(row, `${of.type} shows ${far.type}`).toMatchObject({
          title: of === from ? 'Two' : 'One',
          canDisconnect: true,
          reasons: [{ how: 'linked', note: why }],
        })
      }
    }
    // The first task has one of every kind, and the project it is in.
    const { total, groups } = await connections(ctx, one!.get('task')!)
    expect(total).toBe(9)
    expect(groups.map((g) => g.type)).toEqual([
      'project',
      'person',
      'organisation',
      'task',
      'meeting',
      'communication',
      'reading',
      'note',
    ])
    const project = await connections(ctx, two!.get('project')!)
    expect(project.groups.map((g) => g.type)).toEqual([
      'meeting',
      'project',
      'person',
      'task',
      'reading',
    ])
  })
})

describe('the fields', () => {
  it('each show from both sides, by name', async () => {
    const ctx = await setup()
    const project: End = { type: 'project', id: await createProject(ctx, 'Move') }
    const org: End = {
      type: 'organisation',
      id: (await createOrganisation(ctx, { name: 'Wise' })).id,
    }
    const mira: End = {
      type: 'person',
      id: (await createPerson(ctx, { name: 'Mira', projectIds: [project.id as never] })).id,
    }
    await patch(
      ctx,
      `/api/v1/people/${mira.id}/roles`,
      { roles: [{ organisationId: org.id, title: 'Engineer', from: '2025-01' }] },
      'PUT',
    )
    const parent: End = { type: 'task', id: await createTask(ctx, project.id as never, 'Pack') }
    const child: End = {
      type: 'task',
      id: await createTask(ctx, project.id as never, 'Books', parent.id as never),
    }
    const other: End = { type: 'task', id: await createTask(ctx, project.id as never, 'Van') }
    await patch(ctx, `/api/v1/tasks/${other.id}/dependencies/${child.id}`, {}, 'PUT')
    const meeting: End = {
      type: 'meeting',
      id: (
        await createMeeting(ctx, {
          title: 'Viewing',
          projectId: project.id as never,
          attendeeIds: [mira.id as never],
        })
      ).meetingId,
    }
    const reading: End = { type: 'reading', id: (await createReading(ctx)).id }
    await patch(ctx, `/api/v1/reading/${reading.id}`, {
      projectId: project.id,
      recommendedById: mira.id,
    })
    const first: End = {
      type: 'communication',
      id: await message(ctx, {
        subject: 'Lease',
        projectId: project.id,
        parties: [
          { type: 'person', id: mira.id },
          { type: 'organisation', id: org.id },
        ],
      }),
    }
    const hung: End = { type: 'note', id: await note(ctx, { anchor: mira }) }

    const seen: [End, End, string, string][] = [
      [parent, project, 'project', 'project'],
      [meeting, project, 'project', 'project'],
      [reading, project, 'project', 'project'],
      [first, project, 'project', 'project'],
      [mira, project, 'member', 'member'],
      [child, parent, 'parent', 'subtask'],
      [other, child, 'waiting-on', 'waited-on-by'],
      [meeting, mira, 'attending', 'attending'],
      [reading, mira, 'recommended', 'recommended'],
      [first, mira, 'party', 'party'],
      [first, org, 'party', 'party'],
      [mira, org, 'works-at', 'works-at'],
      [hung, mira, 'note-on', 'note-on'],
    ]
    for (const [of, far, there, back] of seen) {
      expect(how((await rowOf(ctx, of, far))?.reasons)[0], `${of.type} to ${far.type}`).toBe(there)
      expect(how((await rowOf(ctx, far, of))?.reasons)[0], `${far.type} to ${of.type}`).toBe(back)
    }

    // The facts a row shows.
    expect(await rowOf(ctx, project, meeting)).toMatchObject({
      at: '2026-03-02T09:00:00.000Z',
      upcoming: false,
      durationMinutes: 30,
      projectName: 'Move',
      attendees: [{ id: mira.id, name: 'Mira' }],
    })
    expect(await rowOf(ctx, project, mira)).toMatchObject({ jobTitle: 'Engineer', org: 'Wise' })
    expect(await rowOf(ctx, project, parent)).toMatchObject({ progress: { done: 0, total: 1 } })
    expect(await rowOf(ctx, project, child)).toMatchObject({ progress: null, parentTitle: 'Pack' })
    expect(await rowOf(ctx, org, mira)).toMatchObject({
      reasons: [
        { field: 'works-at', jobTitle: 'Engineer', from: '2025-01', to: null, past: false },
      ],
    })
    expect(await rowOf(ctx, mira, first)).toMatchObject({
      party: { name: 'Mira' },
      yourTurn: true,
      projectName: 'Move',
    })

    // What a page shows as a value of its own is left out, and the totals follow.
    const without = { own: 'without' }
    expect(await rowOf(ctx, meeting, project, without)).toBeUndefined()
    expect(await rowOf(ctx, project, meeting, without)).toBeDefined()
    expect(await rowOf(ctx, project, parent, without)).toBeUndefined()
    expect(await rowOf(ctx, mira, org, without)).toBeUndefined()
    expect(await rowOf(ctx, org, mira, without)).toBeDefined()
    // A note's page has no values: what it is about is the first of its connections.
    expect(await rowOf(ctx, hung, mira, without)).toBeDefined()
    const all = (await connections(ctx, meeting)).total
    const left = (await connections(ctx, meeting, without)).total
    expect(all).toBe(3)
    expect(left).toBe(1)
    await connect(ctx, { from: meeting, to: project, as: 'link', why: 'the flat' })
    expect(await rowOf(ctx, meeting, project, without)).toBeDefined()
  })

  it('makes one row of all its reasons, the strongest first', async () => {
    const ctx = await setup()
    const mira = await createPerson(ctx, { name: 'Mira' })
    const person: End = { type: 'person', id: mira.id }
    const project: End = { type: 'project', id: await createProject(ctx, 'Move') }
    const task: End = {
      type: 'task',
      id: await createTask(ctx, project.id as never, 'Ask', undefined, {
        notes: `Ask [@Mira](ctws://person/${mira.id}) first.`,
      }),
    }
    await connect(ctx, { from: person, to: task, why: 'she knows' })
    expect((await rowOf(ctx, person, task))?.reasons).toMatchObject([
      { how: 'linked', note: 'she knows' },
      { how: 'mentioned', outgoing: false },
    ])
    expect((await rowOf(ctx, task, person))?.reasons).toMatchObject([
      { how: 'linked' },
      { how: 'mentioned', outgoing: true },
    ])
    expect((await connections(ctx, person)).total).toBe(1)
  })
})

describe('totals', () => {
  it('are true past five and past a page, and a kind pages and searches', async () => {
    const ctx = await setup()
    const org = await createOrganisation(ctx, { name: 'Wise' })
    const of: End = { type: 'organisation', id: org.id }
    const project = await createProject(ctx, 'P')
    const first = await createTask(ctx, project, 'Task 1')
    // The rest as copies of it: hundreds through the API would take minutes.
    await ctx.db.execute(sql`
      insert into tasks select (jsonb_populate_record(t, jsonb_build_object(
        'id', gen_random_uuid(), 'title', 'Task ' || n))).*
      from tasks t, generate_series(2, 450) n where t.id = ${first}`)
    await ctx.db.execute(sql`
      insert into relations (id, workspace_id, from_type, from_id, to_type, to_id, origin, note)
      select gen_random_uuid(), p.workspace_id, 'task', t.id, 'organisation', ${org.id}, 'manual',
        case when t.title = 'Task 7' then 'the visa' end
      from tasks t join projects p on p.id = t.project_id`)
    const home = await connections(ctx, of)
    const tasks = home.groups.find((g) => g.type === 'task')!
    expect(tasks).toMatchObject({ total: 450, all: 450 })
    expect(tasks.items).toHaveLength(5)
    expect(home.page).toBeNull()
    // The project too, through them.
    expect(home.total).toBe(451)

    const ids = new Set<string>()
    let cursor: string | null = null
    do {
      const { groups, page, total } = await connections(ctx, of, {
        kind: 'task',
        ...(cursor ? { cursor } : {}),
      })
      expect(total).toBe(451)
      expect(groups[0]!.total).toBe(450)
      for (const i of groups[0]!.items) ids.add(i.id)
      cursor = page!.nextCursor
    } while (cursor)
    expect(ids.size).toBe(450)

    const named = await connections(ctx, of, { kind: 'task', q: 'Task 44' })
    expect(named.groups[0]).toMatchObject({ total: 11, all: 450 })
    const byWhy = await connections(ctx, of, { kind: 'task', q: 'VISA' })
    expect(byWhy.groups[0]).toMatchObject({ total: 1, items: [{ title: 'Task 7' }] })
    const none = await connections(ctx, of, { kind: 'task', q: 'zebra' })
    expect(none.groups).toMatchObject([{ total: 0, all: 450, items: [] }])
  })
})

describe('a repeating meeting', () => {
  it('is one row, at its next date', async () => {
    const ctx = await setup()
    const mira = await createPerson(ctx, { name: 'Mira' })
    const of: End = { type: 'person', id: mira.id }
    const with_ = { attendeeIds: [mira.id] }
    await createMeeting(ctx, {
      ...with_,
      title: 'Weekly',
      startsLocal: '2026-01-05T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
    })
    await createMeeting(ctx, {
      ...with_,
      title: 'Over',
      startsLocal: '2026-01-06T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20260301T000000',
    })
    await createMeeting(ctx, { ...with_, title: 'Tomorrow', startsLocal: '2026-06-11T09:00' })
    await createMeeting(ctx, { ...with_, title: 'April', startsLocal: '2026-04-01T09:00' })
    const { groups } = await connections(ctx, of)
    expect(groups[0]!.total).toBe(4)
    expect(
      groups[0]!.items.map((i) => i.type === 'meeting' && [i.title, i.at, i.upcoming, i.earlier]),
    ).toEqual([
      ['Tomorrow', '2026-06-11T09:00:00.000Z', true, 0],
      ['Weekly', '2026-06-15T09:00:00.000Z', true, 23],
      ['April', '2026-04-01T09:00:00.000Z', false, 0],
      ['Over', '2026-02-24T09:00:00.000Z', false, 7],
    ])
  })

  it('is one row after it was changed from a date on, from every side', async () => {
    const ctx = await setup()
    const mira = await createPerson(ctx, { name: 'Mira' })
    const person: End = { type: 'person', id: mira.id }
    const weekly = await createMeeting(ctx, {
      title: 'Weekly',
      startsLocal: '2026-01-05T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      attendeeIds: [mira.id],
    })
    const early: End = { type: 'meeting', id: weekly.meetingId }
    const task: End = {
      type: 'task',
      id: await createTask(ctx, await createProject(ctx), 'Agenda'),
    }
    await connect(ctx, { from: early, to: task, why: 'made in it' })
    const res = await tryFollowing(ctx, weekly.meetingId, '2026-05-04T09:00', { title: 'Weekly 2' })
    const late: End = { type: 'meeting', id: res }

    const { groups } = await connections(ctx, person)
    expect(groups).toMatchObject([
      { type: 'meeting', total: 1, items: [{ id: late.id, title: 'Weekly 2', earlier: 23 }] },
    ])
    for (const part of [early, late]) {
      expect(await rowOf(ctx, part, task)).toMatchObject({ reasons: [{ note: 'made in it' }] })
      expect((await connections(ctx, part)).total).toBe(2)
    }
    expect((await connections(ctx, task)).groups.find((g) => g.type === 'meeting')).toMatchObject({
      total: 1,
      items: [{ id: late.id }],
    })
  })
})

async function tryFollowing(ctx: Harness, id: string, from: string, fields: object) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1/meetings/${id}/successors`,
    headers: ctx.authed,
    payload: { from, ...fields },
  })
  expect(res.statusCode, res.body).toBe(201)
  return (res.json() as { meetingId: string }).meetingId
}

describe('through a third thing', () => {
  it('joins an organisation and a project by a task, with its stage', async () => {
    const ctx = await setup()
    const org: End = {
      type: 'organisation',
      id: (await createOrganisation(ctx, { name: 'Wise' })).id,
    }
    const project: End = { type: 'project', id: await createProject(ctx, 'Job hunt') }
    const task: End = { type: 'task', id: await createTask(ctx, project.id as never, 'Engineer') }
    await connect(ctx, { from: task, to: org })
    for (const [of, far] of [
      [org, project],
      [project, org],
    ] as const) {
      expect(await rowOf(ctx, of, far)).toMatchObject({
        canDisconnect: false,
        stage: null,
        reasons: [{ how: 'through', via: { type: 'task', id: task.id, title: 'Engineer' } }],
      })
    }
  })

  it('says what is open under a task, the soonest due first, and lists that task by it', async () => {
    const ctx = await setup()
    const { id } = await createOrganisation(ctx, { name: 'Monzo' })
    const org: End = { type: 'organisation', id }
    const project = await createProject(ctx, 'Job hunt')
    const task = (title: string, parentId?: string) =>
      createTask(ctx, project, title, parentId as never)
    const due = (at: string, dueAt: string) => patch(ctx, `/api/v1/tasks/${at}`, { dueAt })
    const [plain, top] = [await task('Read their blog'), await task('Backend engineer')]
    await due(plain, '2026-06-20T12:00:00Z')
    const group = await task('Before the onsite', top)
    const late = await task('Send the references', group)
    await due(late, '2026-06-04T12:00:00Z')
    const [done, two, three, four] = [
      await task('Apply', top),
      await task('Book a train', top),
      await task('Ask about pay', top),
      await task('Read the brief', top),
    ]
    await patch(ctx, `/api/v1/tasks/${done}`, { status: 'done' })
    for (const x of [plain, top]) await connect(ctx, { from: { type: 'task', id: x }, to: org })
    const read = await connections(ctx, org)
    const tasks = read.groups.flatMap((g) => g.items).flatMap((x) => (x.type === 'task' ? [x] : []))
    expect(tasks.map((t) => t.id)).toEqual([top, plain])
    expect(tasks[0]!.openBelow).toMatchObject({
      total: 4,
      items: [
        { id: late, title: 'Send the references', status: 'todo' },
        { id: two, dueAt: null },
        { id: three },
      ],
    })
    expect(tasks[0]!.openBelow.items.map((t) => t.id)).not.toContain(four)
    expect(tasks[1]!.openBelow).toEqual({ total: 0, items: [] })
  })

  it('joins an organisation and what its people were in, only while they were there', async () => {
    const ctx = await setup()
    const org: End = {
      type: 'organisation',
      id: (await createOrganisation(ctx, { name: 'Wise' })).id,
    }
    const person = async (name: string, from: string | null, to: string | null) => {
      const { id } = await createPerson(ctx, { name })
      await patch(
        ctx,
        `/api/v1/people/${id}/roles`,
        { roles: [{ organisationId: org.id, from, to }] },
        'PUT',
      )
      return id
    }
    const now = await person('Now', '2026-01', null)
    const left = await person('Left', null, '2026-03')
    const later = await person('Later', '2026-05', null)
    const cases = [
      [now, false],
      [left, true],
      [later, null],
    ] as const
    for (const [who, past] of cases) {
      const meeting: End = {
        type: 'meeting',
        id: (await createMeeting(ctx, { attendeeIds: [who] })).meetingId,
      }
      const said: End = {
        type: 'communication',
        id: await message(ctx, {
          occurredAt: '2026-03-05T09:00:00Z',
          parties: [{ type: 'person', id: who }],
        }),
      }
      for (const far of [meeting, said]) {
        for (const [a, b] of [
          [org, far],
          [far, org],
        ] as const) {
          const row = await rowOf(ctx, a, b)
          if (past === null) expect(row).toBeUndefined()
          else {
            expect(row).toMatchObject({
              canDisconnect: false,
              reasons: [{ how: 'through', via: { type: 'person', id: who }, past }],
            })
          }
        }
      }
    }
  })
})

describe('mentions in the notes of a person and an organisation', () => {
  it('are connections, and go with the text', async () => {
    const ctx = await setup()
    const mira: End = { type: 'person', id: (await createPerson(ctx, { name: 'Mira' })).id }
    const at = (e: End) => `Met [@her](ctws://${e.type}/${e.id}) there.`
    const chloe: End = {
      type: 'person',
      id: (await createPerson(ctx, { name: 'Chloe', note: at(mira) })).id,
    }
    const org: End = {
      type: 'organisation',
      id: await made(ctx, '/api/v1/organisations', { name: 'Wise', note: at(mira) }),
    }
    for (const from of [chloe, org]) {
      expect(await rowOf(ctx, mira, from)).toMatchObject({
        canDisconnect: false,
        reasons: [{ how: 'mentioned', outgoing: false }],
      })
      expect(how((await rowOf(ctx, from, mira))?.reasons)).toEqual(['mentioned'])
    }
    await patch(ctx, `/api/v1/people/${chloe.id}`, { note: 'Nobody.' })
    await patch(ctx, `/api/v1/organisations/${org.id}`, { note: `${at(mira)} ${at(chloe)}` })
    expect(await rowOf(ctx, mira, chloe)).toBeUndefined()
    expect(how((await rowOf(ctx, org, chloe))?.reasons)).toEqual(['mentioned'])

    // Folded into another, its note comes over with what that names, and a text that names it names the other.
    const kept: End = {
      type: 'organisation',
      id: (await createOrganisation(ctx, { name: 'W' })).id,
    }
    await patch(ctx, `/api/v1/people/${chloe.id}`, { note: at(org) })
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/organisations/${org.id}/merge`,
      headers: ctx.authed,
      payload: { into: kept.id },
    })
    // Each names the other now.
    expect(how((await rowOf(ctx, chloe, kept))?.reasons)).toEqual(['mentioned', 'mentioned'])
    expect(how((await rowOf(ctx, kept, mira))?.reasons)).toEqual(['mentioned'])
    const { rows } = await ctx.db.execute(sql`select note from people where id = ${chloe.id}`)
    expect(rows[0]).toEqual({ note: at(kept) })
  })
})

async function remove(ctx: Harness, id: string) {
  const url = `/api/v1/communication/${id}`
  const res = await ctx.app.inject({ method: 'DELETE', url, headers: ctx.authed })
  expect(res.statusCode, res.body).toBe(204)
}

const byHand = async (ctx: Harness) =>
  (
    await ctx.db.execute(sql`
      select from_id::text as "from", to_id::text as "to", note
      from relations where origin = 'manual'`)
  ).rows as { from: string; to: string; note: string | null }[]

it('a thread is one thing: a task connected to an earlier message shows on the latest', async () => {
  const ctx = await setup()
  const home = await createProject(ctx, 'Home')
  const first = await message(ctx, { subject: 'Lease' })
  const { threadId } = (
    await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/communication/${first}`,
      headers: ctx.authed,
    })
  ).json() as { threadId: string }
  const later = await message(ctx, { threadId, occurredAt: '2026-06-10T09:00:00Z' })
  const task: End = { type: 'task', id: await createTask(ctx, home as never, 'Sign') }
  await connect(ctx, { from: { type: 'communication', id: first }, to: task })
  expect(how((await rowOf(ctx, { type: 'communication', id: later }, task))?.reasons)).toEqual([
    'linked',
  ])
  // While the thread has another message, what is connected to one stays with that one.
  const goes = async (id: string) =>
    (
      (
        await ctx.app.inject({
          method: 'GET',
          url: `/api/v1/relations?type=communication&id=${id}&goes=true`,
          headers: ctx.authed,
        })
      ).json() as { goes: { connections: number } }
    ).goes.connections
  expect([await goes(first), await goes(later)]).toEqual([0, 0])
  await remove(ctx, first)
  expect(how((await rowOf(ctx, { type: 'communication', id: later }, task))?.reasons)).toEqual([
    'linked',
  ])
  // The last one takes it.
  expect(await goes(later)).toBe(1)
  await remove(ctx, later)
  expect(await byHand(ctx)).toEqual([])
})

it('what is connected to a message stays with its thread when the message is deleted', async () => {
  const ctx = await setup()
  const home: End = { type: 'project', id: await createProject(ctx, 'Home') }
  const make = (name: string) => createTask(ctx, home.id as never, name)
  const [sign, call, pay, named] = [
    await make('Sign'),
    await make('Call'),
    await make('Pay'),
    await make('Named'),
  ]
  const first = await message(ctx, {
    subject: 'Lease',
    body: `See [@it](ctws://task/${named}).`,
  })
  const { rows } = await ctx.db.execute(
    sql`select thread_id::text as id from communications where id = ${first}`,
  )
  const threadId = rows[0]!.id as string
  const middle = await message(ctx, { threadId, occurredAt: '2026-06-09T10:00:00Z' })
  const last = await message(ctx, { threadId, occurredAt: '2026-06-09T11:00:00Z' })
  // Another thread, which is to keep what it has.
  const other = await message(ctx, { subject: 'Other' })
  const link = (from: string, to: string, why?: string) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/v1/relations',
      headers: ctx.authed,
      payload: {
        from: from === pay ? { type: 'task', id: from } : { type: 'communication', id: from },
        to: from === pay ? { type: 'communication', id: to } : { type: 'task', id: to },
        ...(why && { note: why }),
      },
    })
  await link(first, sign, 'the lease to sign')
  await link(pay, first, 'the deposit')
  await link(other, sign)
  // The same task on two of the messages, as threads joined together leave it.
  await ctx.db.execute(sql`
    insert into relations (id, workspace_id, from_type, from_id, to_type, to_id, origin, note, created_at)
    select gen_random_uuid(), workspace_id, 'communication', m.id::uuid, 'task', ${call}::uuid,
           'manual', m.why, created_at
    from relations, (values (${first}, 'ask'), (${last}, 'by phone')) as m(id, why)
    where note = 'the deposit'`)

  await remove(ctx, first)
  const kept = [
    { from: last, to: call, note: 'by phone; ask' },
    { from: last, to: sign, note: 'the lease to sign' },
    { from: other, to: sign, note: null },
    { from: pay, to: last, note: 'the deposit' },
  ]
  const sorted = (list: { from: string; to: string }[]) =>
    list.sort((a, b) => (a.from + a.to < b.from + b.to ? -1 : 1))
  expect(sorted(await byHand(ctx))).toEqual(sorted(kept))
  // What its text mentioned went with the text.
  const page: End = { type: 'communication', id: middle }
  expect(await rowOf(ctx, page, { type: 'task', id: named })).toBeUndefined()

  // The latest goes: they are on the one before it.
  await remove(ctx, last)
  expect(sorted(await byHand(ctx))).toEqual(
    sorted(
      kept.map((r) => ({
        ...r,
        from: r.from === last ? middle : r.from,
        to: r.to === last ? middle : r.to,
      })),
    ),
  )
})

it('the web links and the reminder of a message stay with its thread when it is deleted', async () => {
  const ctx = await setup()
  const first = await message(ctx, { subject: 'Lease' })
  const { rows } = await ctx.db.execute(
    sql`select thread_id::text as id from communications where id = ${first}`,
  )
  const threadId = rows[0]!.id as string
  const last = await message(ctx, { threadId, occurredAt: '2026-06-09T11:00:00Z' })
  const call = async (method: 'GET' | 'PUT', url: string, payload?: object) =>
    (
      await ctx.app.inject({
        method,
        url: `/api/v1${url}`,
        headers: ctx.authed,
        ...(payload && { payload }),
      })
    ).json()
  const remind = (id: string, onDay: string, why?: string) =>
    call('PUT', `/reminders/communication/${id}`, { onDay, ...(why && { why }) })
  const reminder = async (id: string) =>
    (await call('GET', `/reminders/communication/${id}`)).reminder
  const goes = async (id: string) =>
    (await call('GET', `/relations?type=communication&id=${id}&goes=true`)).goes
  await ctx.db.execute(sql`
    insert into resources (id, workspace_id, owner_type, owner_id, url, rank)
    select gen_random_uuid(), workspace_id, 'communication', id, 'https://example.com/plan', 'm'
    from communications where thread_id = ${threadId}`)

  // Found from each of its messages; the sooner of two is the thread's.
  await remind(first, '2026-06-20', 'Sign it')
  expect(await reminder(last)).toMatchObject({ object: { id: first }, onDay: '2026-06-20' })
  await remind(last, '2026-06-25', 'Ask')
  expect(await reminder(last)).toMatchObject({ object: { id: first }, why: 'Sign it' })

  expect(await goes(first)).toMatchObject({ savedLinks: 0, reminders: 0 })
  await remove(ctx, first)
  expect(await reminder(last)).toMatchObject({
    object: { id: last },
    onDay: '2026-06-20',
    why: 'Sign it',
  })
  expect((await call('GET', '/reminders?view=list')).reminders).toHaveLength(1)
  // An address both had is there once.
  expect(await goes(last)).toMatchObject({ savedLinks: 1, reminders: 1 })
  await remove(ctx, last)
  expect((await call('GET', '/reminders?view=list')).reminders).toEqual([])
})

it('a message in a project’s list is connected and disconnected alone, a thread whole', async () => {
  const ctx = await setup()
  const home: End = { type: 'project', id: await createProject(ctx, 'Home') }
  const first: End = { type: 'communication', id: await message(ctx, { subject: 'Lease' }) }
  const { threadId } = (
    await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/communication/${first.id}`,
      headers: ctx.authed,
    })
  ).json() as { threadId: string }
  const later: End = {
    type: 'communication',
    id: await message(ctx, { threadId, occurredAt: '2026-06-10T09:00:00Z' }),
  }
  const inIt = async () =>
    [
      await rowOf(ctx, home, first).then((r) => r !== undefined),
      await rowOf(ctx, home, later).then((r) => r !== undefined),
    ].map(Number)

  await connect(ctx, { from: home, to: first })
  expect(await inIt()).toEqual([1, 0])
  await connect(ctx, { from: home, to: later })
  const one = await disconnect(ctx, home, first)
  expect(await inIt()).toEqual([0, 1])
  await undo(ctx, one.undo)
  expect(await inIt()).toEqual([1, 1])

  const whole = await disconnect(ctx, later, home)
  expect(await inIt()).toEqual([0, 0])
  await undo(ctx, whole.undo)
  expect(await inIt()).toEqual([1, 1])
})

it('is not found for another account, and never holds what another has', async () => {
  const ctx = await setup()
  const other = await secondUser(ctx)
  const mine: End = { type: 'project', id: await createProject(ctx, 'Mine') }
  const res = await other.app.inject({
    method: 'GET',
    url: `/api/v1/connections?type=project&id=${mine.id}`,
    headers: other.authed,
  })
  expect(res.statusCode).toBe(404)
  const refused = await other.app.inject({
    method: 'GET',
    url: `/api/v1/connections?type=project&id=${await createProject(other)}&cursor=5`,
    headers: other.authed,
  })
  expect(refused.statusCode).toBe(400)
})

describe('a project', () => {
  it('shows meetings that are over and messages that are answered, all of them counted', async () => {
    const ctx = await setup()
    const project: End = { type: 'project', id: await createProject(ctx, 'Atlas') }
    for (let i = 1; i <= 7; i++) {
      await made(ctx, '/api/v1/meetings', {
        title: `Past ${i}`,
        startsLocal: `2025-03-0${i}T09:00`,
        timeZone: 'UTC',
        durationMinutes: 30,
        projectId: project.id,
      })
    }
    const asked = await message(ctx, {
      direction: 'sent',
      occurredAt: '2026-06-01T09:00:00Z',
      projectId: project.id,
      awaitingReply: true,
    })
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/communication/${asked}/reply`,
      headers: ctx.authed,
      payload: { occurredAt: '2026-06-02T09:00:00Z' },
    })
    expect(res.statusCode, res.body).toBeLessThan(300)
    const { groups } = await connections(ctx, project)
    const of = (type: ObjectType) => groups.find((g) => g.type === type)
    expect(of('meeting')).toMatchObject({ total: 7 })
    expect(of('meeting')!.items).toHaveLength(5)
    expect(of('communication')).toMatchObject({ total: 2 })
  })
})

describe('a message in the list', () => {
  it('names who it is from, or everyone it went to, by its direction', async () => {
    const ctx = await setup()
    const project: End = { type: 'project', id: await createProject(ctx, 'Atlas') }
    const [ann, bo, cy] = await Promise.all(
      ['Ann', 'Bo', 'Cy'].map(async (name) => (await createPerson(ctx, { name })).id),
    )
    const as = (id: string | undefined, role?: string) => ({ type: 'person', id, role })
    const names = async (body: object) => {
      const id = await message(ctx, { channel: 'email', ...body, projectId: project.id })
      const row = await rowOf(ctx, project, { type: 'communication', id })
      return row?.type === 'communication' ? row.parties : null
    }
    const address = { type: 'address', address: 'dee@x.test', role: 'to' }
    expect(
      await names({
        direction: 'received',
        parties: [as(bo, 'to'), as(ann, 'from'), as(cy, 'cc')],
      }),
    ).toEqual([{ id: ann, name: 'Ann', from: true }])
    expect(
      await names({
        direction: 'sent',
        parties: [as(ann, 'to'), as(bo, 'to'), address, as(cy, 'cc')],
      }),
    ).toEqual([
      { id: ann, name: 'Ann' },
      { id: bo, name: 'Bo' },
      { id: null, name: 'dee@x.test' },
    ])
    expect(await names({ direction: 'sent', parties: [as(cy, 'bcc'), as(bo, 'to')] })).toEqual([
      { id: bo, name: 'Bo' },
    ])
    expect(
      await names({ direction: 'received', channel: 'call', parties: [as(ann), as(bo)] }),
    ).toEqual([
      { id: ann, name: 'Ann' },
      { id: bo, name: 'Bo' },
    ])
  })
})

describe('people of an organisation', () => {
  it('who work there now come before who did, in the first few and in a page', async () => {
    const ctx = await setup()
    const org: End = {
      type: 'organisation',
      id: (await createOrganisation(ctx, { name: 'Wise' })).id,
    }
    for (const [name, to] of [
      ['Ada', '2024-05'],
      ['Ben', '2024-05'],
      ['Cleo', null],
      ['Dov', null],
      ['Eve', null],
      ['Fay', null],
    ] as const) {
      const { id } = await createPerson(ctx, { name })
      const roles = [{ organisationId: org.id, from: '2020-01', to }]
      await patch(ctx, `/api/v1/people/${id}/roles`, { roles }, 'PUT')
    }
    const names = (read: Awaited<ReturnType<typeof connections>>) =>
      read.groups.flatMap((g) => g.items).map((x) => x.title)
    const all = ['Cleo', 'Dov', 'Eve', 'Fay', 'Ada', 'Ben']
    // Six are shown: a way to one more would take the place of it.
    expect(names(await connections(ctx, org))).toEqual(all)
    const page = { kind: 'person', limit: '4' }
    expect(names(await connections(ctx, org, page))).toEqual(all.slice(0, 4))

    const { id } = await createPerson(ctx, { name: 'Gil' })
    await connect(ctx, { from: org, to: { type: 'person', id }, as: 'field' })
    const more = await connections(ctx, org)
    expect(names(more)).toEqual(['Cleo', 'Dov', 'Eve', 'Fay', 'Gil'])
    // Those not shown are counted, and how many of them worked there before.
    expect(more.groups[0]).toMatchObject({ total: 7, past: 2 })
    expect((await connections(ctx, org, { ...page, q: 'ada' })).groups[0]).toMatchObject({
      total: 1,
      past: 1,
    })
  })

  it('are connected with the role they have there, which Undo takes away', async () => {
    const ctx = await setup()
    const [org, was]: End[] = await Promise.all(
      ['Wise', 'Monzo'].map(async (name) => ({
        type: 'organisation' as const,
        id: (await createOrganisation(ctx, { name })).id,
      })),
    )
    const mira: End = { type: 'person', id: (await createPerson(ctx, { name: 'Mira' })).id }
    await connect(ctx, { from: mira, to: was!, as: 'field', jobTitle: 'Engineer' })
    const { undo: steps } = await connect(ctx, {
      from: org!,
      to: mira,
      as: 'field',
      jobTitle: 'Recruiter',
    })
    const roleAt = async (at: End) => (await rowOf(ctx, at, mira))?.reasons
    expect(await roleAt(org!)).toMatchObject([{ field: 'works-at', jobTitle: 'Recruiter' }])
    expect(await roleAt(was!)).toMatchObject([{ field: 'works-at', jobTitle: 'Engineer' }])
    await undo(ctx, steps)
    expect(await roleAt(org!)).toBeUndefined()
    expect(await roleAt(was!)).toMatchObject([{ jobTitle: 'Engineer' }])

    // Said where there is no job for it, it is refused, not dropped.
    const project: End = { type: 'project', id: await createProject(ctx, 'Move') }
    for (const body of [
      { from: mira, to: project, jobTitle: 'Lead' },
      { from: mira, to: org!, as: 'link' as const, jobTitle: 'Lead' },
      { from: mira, to: was!, as: 'field' as const, jobTitle: 'Lead' },
    ])
      expect((await tryPost(ctx, '/api/v1/connections', body)).statusCode).toBe(422)
  })
})
