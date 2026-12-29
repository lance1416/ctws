import type { UndoStep } from '@ctws/contracts'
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
  pairOf,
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

const person = async (ctx: Harness, name: string): Promise<End> => ({
  type: 'person',
  id: (await createPerson(ctx, { name })).id,
})
const project = async (ctx: Harness, name: string): Promise<End> => ({
  type: 'project',
  id: await createProject(ctx, name),
})
const meeting = async (ctx: Harness, fields: object = {}): Promise<End> => ({
  type: 'meeting',
  id: (await createMeeting(ctx, fields)).meetingId,
})
const organisation = async (ctx: Harness, name: string): Promise<End> => ({
  type: 'organisation',
  id: (await createOrganisation(ctx, { name })).id,
})
const task = async (ctx: Harness, home: End, name: string): Promise<End> => ({
  type: 'task',
  id: await createTask(ctx, home.id as never, name),
})
const reading = async (ctx: Harness): Promise<End> => ({
  type: 'reading',
  id: (await createReading(ctx)).id,
})
const message = async (ctx: Harness): Promise<End> => ({
  type: 'communication',
  id: await made(ctx, '/api/v1/communication', {
    direction: 'received',
    channel: 'message',
    parties: [{ type: 'address', address: 'a@example.com' }],
  }),
})

/** The reasons as a page has them, without the ids. */
const reasonsOf = async (ctx: Harness, a: End, b: End) =>
  (await rowOf(ctx, a, b))?.reasons.map((r) =>
    r.how === 'field' ? r.field : r.how === 'linked' ? `linked:${r.note}` : r.how,
  )

/** The whole row, but for when a note was last edited: taking a change back is one. */
const rowSaid = async (ctx: Harness, a: End, b: End) => {
  const row = await rowOf(ctx, a, b)
  return row && { ...row, updatedAt: null }
}

describe('connect', () => {
  it('uses the field two kinds have, from either end, and a link where there is none', async () => {
    const ctx = await setup()
    const [home, mira, org] = [
      await project(ctx, 'Move'),
      await person(ctx, 'Mira'),
      await organisation(ctx, 'Wise'),
    ]
    const [met, read, said, todo] = [
      await meeting(ctx),
      await reading(ctx),
      await message(ctx),
      await task(ctx, home, 'Pack'),
    ]
    const fields: [End, End, string][] = [
      [home, mira, 'member'],
      [met, home, 'project'],
      [home, read, 'project'],
      [said, home, 'project'],
      [mira, met, 'attending'],
      [read, mira, 'recommended'],
      [org, mira, 'works-at'],
      [mira, todo, 'linked:null'],
      [said, mira, 'linked:null'],
      [org, home, 'linked:null'],
    ]
    for (const [from, to, how] of fields) {
      const said = await connect(ctx, { from, to })
      expect(said.already, how).toBe(false)
      expect(await reasonsOf(ctx, from, to), `${from.type}, ${to.type}`).toContain(how)
      expect(await reasonsOf(ctx, to, from), `${to.type}, ${from.type}`).toContain(how)
      const again = await connect(ctx, { from: to, to: from })
      expect(again).toMatchObject({ already: true, undo: [] })
      await undo(ctx, said.undo)
      expect((await reasonsOf(ctx, from, to)) ?? [], how).not.toContain(how)
      // Undone already: nothing more to take back.
      await undo(ctx, said.undo)
    }
  })

  it('keeps why beside a field, and changes the one there is', async () => {
    const ctx = await setup()
    const [home, mira] = [await project(ctx, 'Move'), await person(ctx, 'Mira')]
    const first = await connect(ctx, { from: home, to: mira, why: 'has a van' })
    expect(await reasonsOf(ctx, home, mira)).toEqual(['member', 'linked:has a van'])
    const second = await connect(ctx, { from: mira, to: home, why: 'has two' })
    expect(second.already).toBe(true)
    expect(await reasonsOf(ctx, home, mira)).toEqual(['member', 'linked:has two'])
    await undo(ctx, second.undo)
    expect(await reasonsOf(ctx, home, mira)).toEqual(['member', 'linked:has a van'])
    await undo(ctx, first.undo)
    expect(await rowOf(ctx, home, mira)).toBeUndefined()
  })

  it('says which project a meeting is in, leaves it there, and moves it when told to', async () => {
    const ctx = await setup()
    const [hackney, hunt] = [await project(ctx, 'Hackney'), await project(ctx, 'Job hunt')]
    const met = await meeting(ctx, { projectId: hackney.id })
    expect(await pairOf(ctx, hunt, met)).toMatchObject({
      reasons: [],
      field: { field: 'project', state: 'taken', holds: { title: 'Hackney' } },
    })
    expect(await pairOf(ctx, met, hackney)).toMatchObject({ field: { state: 'here' } })
    const refused = await tryPost(ctx, '/api/v1/connections', { from: met, to: hunt, as: 'field' })
    expect(refused.statusCode).toBe(409)

    const linked = await connect(ctx, { from: hunt, to: met })
    expect(await reasonsOf(ctx, hunt, met)).toEqual(['linked:null'])
    expect(await reasonsOf(ctx, hackney, met)).toEqual(['project'])
    await undo(ctx, linked.undo)

    const moved = await connect(ctx, { from: hunt, to: met, as: 'field', move: true })
    expect(await reasonsOf(ctx, hunt, met)).toEqual(['project'])
    expect(await rowOf(ctx, hackney, met)).toBeUndefined()
    await undo(ctx, moved.undo)
    expect(await rowOf(ctx, hunt, met)).toBeUndefined()
    expect(await reasonsOf(ctx, hackney, met)).toEqual(['project'])
  })

  it('refuses a field two kinds have not, and what is not there', async () => {
    const ctx = await setup()
    const other = await secondUser(ctx)
    const [mira, chloe, theirs] = [
      await person(ctx, 'Mira'),
      await person(ctx, 'Chloe'),
      await person(other, 'Theirs'),
    ]
    const post = async (payload: object) =>
      (await tryPost(ctx, '/api/v1/connections', payload)).statusCode
    expect(await post({ from: mira, to: chloe, as: 'field' })).toBe(422)
    expect(await post({ from: mira, to: theirs })).toBe(404)
    expect(await post({ from: theirs, to: mira })).toBe(404)
  })
})

describe('disconnect', () => {
  it('takes away all that connects them, and Undo puts all of it back', async () => {
    const ctx = await setup()
    const [home, mira, org] = [
      await project(ctx, 'Move'),
      await person(ctx, 'Mira'),
      await organisation(ctx, 'Wise'),
    ]
    const [met, read, said, todo, van] = [
      await meeting(ctx, { projectId: home.id, attendeeIds: [mira.id] }),
      await reading(ctx),
      await message(ctx),
      await task(ctx, home, 'Pack'),
      await task(ctx, home, 'Van'),
    ]
    const hung: End = {
      type: 'note',
      id: await made(ctx, '/api/v1/notes', {
        body: 'n',
        anchor: { ...met, occurrenceId: '2026-03-02T09:00' },
      }),
    }
    for (const [from, to] of [
      [home, mira],
      [home, read],
      [home, said],
      [read, mira],
    ] as const) {
      await connect(ctx, { from, to })
    }
    const put = await ctx.app.inject({
      method: 'PUT',
      url: `/api/v1/tasks/${todo.id}/dependencies/${van.id}`,
      headers: ctx.authed,
    })
    expect(put.statusCode).toBe(204)
    const jobs = [
      { organisationId: org.id, title: 'Lead', from: '2026-01', to: null },
      { organisationId: (await organisation(ctx, 'Else')).id, title: 'Cook', from: null, to: null },
      { organisationId: org.id, title: 'Junior', from: '2020-01', to: '2021-02' },
    ]
    const roles = async (body?: object) => {
      const res = await ctx.app.inject(
        body
          ? {
              method: 'PUT',
              url: `/api/v1/people/${mira.id}/roles`,
              headers: ctx.authed,
              payload: body,
            }
          : { method: 'GET', url: `/api/v1/people/${mira.id}`, headers: ctx.authed },
      )
      expect(res.statusCode, res.body).toBe(200)
      return (res.json() as { roles: object[] }).roles
    }
    await roles({ roles: jobs })

    for (const [from, to] of [
      [home, mira],
      [met, home],
      [mira, met],
      [read, home],
      [home, said],
      [mira, read],
      [org, mira],
      [todo, van],
      [van, todo],
      [met, hung],
    ] as const) {
      const name = `${from.type}, ${to.type}`
      await connect(ctx, { from, to, as: 'link', why: 'by hand' })
      const [here, there] = [await rowSaid(ctx, from, to), await rowSaid(ctx, to, from)]
      expect(here!.reasons.length, name).toBeGreaterThan(1)
      expect(here!.canDisconnect).toBe(true)
      const gone = await disconnect(ctx, from, to)
      expect(
        gone.reasons.filter((r) => r.how !== 'through'),
        name,
      ).toEqual([])
      await undo(ctx, gone.undo)
      expect(await rowSaid(ctx, from, to), name).toEqual(here)
      expect(await rowSaid(ctx, to, from), name).toEqual(there)
      // A second one changes nothing.
      await undo(ctx, gone.undo)
      expect(await rowSaid(ctx, from, to), name).toEqual(here)
      await disconnect(ctx, to, from)
      expect(
        (await rowOf(ctx, from, to))?.reasons.filter((r) => r.how !== 'through') ?? [],
      ).toEqual([])
      await undo(ctx, gone.undo)
    }
    expect(await roles()).toMatchObject(jobs)
  })

  it('leaves a mention, and refuses where only a text, a third thing or a fixed field joins', async () => {
    const ctx = await setup()
    const [home, mira] = [await project(ctx, 'Move'), await person(ctx, 'Mira')]
    const todo: End = {
      type: 'task',
      id: await createTask(ctx, home.id as never, 'Ask', undefined, {
        notes: `[@Mira](ctws://person/${mira.id}) knows.`,
      }),
    }
    await connect(ctx, { from: mira, to: todo })
    const said = await disconnect(ctx, mira, todo)
    expect(said.reasons).toMatchObject([{ how: 'mentioned' }])
    for (const [from, to] of [
      [mira, todo],
      [todo, home],
      [mira, home],
    ]) {
      const res = await tryPost(ctx, '/api/v1/connections/disconnect', { from, to })
      expect(res.statusCode, res.body).toBe(409)
    }
  })

  it('is refused its undo when the field was given to another since', async () => {
    const ctx = await setup()
    const [one, two] = [await project(ctx, 'One'), await project(ctx, 'Two')]
    const met = await meeting(ctx, { projectId: one.id })
    const gone = await disconnect(ctx, met, one)
    await connect(ctx, { from: met, to: two })
    await undo(ctx, gone.undo, 409)
    expect(await reasonsOf(ctx, met, two)).toEqual(['project'])
  })
})

describe('undo takes no step on trust', () => {
  it('nothing of another account, whatever a step names', async () => {
    const ctx = await setup()
    const other = await secondUser(ctx)
    const [home, mira] = [await project(ctx, 'Move'), await person(ctx, 'Mira')]
    const [theirs, them] = [await project(other, 'Theirs'), await person(other, 'Them')]
    const linked = await connect(ctx, { from: home, to: mira, as: 'link', why: 'mine' })
    const relationId = linked.undo[0]!.do === 'unlink' ? linked.undo[0]!.relationId : null
    expect(relationId).not.toBeNull()

    const before = await everything(ctx)
    const put = { do: 'put', field: 'member', over: null } as const
    const steps: UndoStep[] = [
      { do: 'why', relationId: relationId!, note: 'theirs' },
      { ...put, holder: mira, value: home },
      { ...put, holder: them, value: home },
      { ...put, holder: mira, value: theirs },
      { do: 'link', relationId: relationId!, from: them, to: home, note: null, createdAt: at(1) },
      // The id of a link that is there already, for two things of its own.
      { do: 'link', relationId: relationId!, from: them, to: theirs, note: null, createdAt: at(1) },
      { do: 'unlink', relationId: relationId! },
      { do: 'take', field: 'member', holder: mira, value: home },
    ]
    for (const step of steps) {
      const res = await tryPost(other, '/api/v1/connections/undo', { steps: [step] })
      expect([204, 404, 409], JSON.stringify(step)).toContain(res.statusCode)
      expect(await everything(ctx), JSON.stringify(step)).toEqual(before)
    }
    for (const [path, payload] of [
      ['disconnect', { from: home, to: mira }],
      ['', { from: them, to: mira }],
    ] as const) {
      const res = await tryPost(other, `/api/v1/connections${path && `/${path}`}`, payload)
      expect(res.statusCode).toBe(404)
    }
    expect(await everything(ctx)).toEqual(before)
  })

  it('no field that Connect and Disconnect do not write, and no kinds a field does not join', async () => {
    const ctx = await setup()
    const [home, mira, org] = [
      await project(ctx, 'Move'),
      await person(ctx, 'Mira'),
      await organisation(ctx, 'Wise'),
    ]
    const [pack, van] = [await task(ctx, home, 'Pack'), await task(ctx, home, 'Van')]
    const said = await message(ctx)
    const met = await meeting(ctx)
    const put = { do: 'put', over: null } as const
    const before = await everything(ctx)
    const steps: [object, number][] = [
      [{ ...put, field: 'project', holder: pack, value: home }, 422],
      [{ ...put, field: 'parent', holder: pack, value: van }, 422],
      [{ ...put, field: 'party', holder: said, value: mira }, 422],
      [{ ...put, field: 'thread', holder: said, value: said }, 422],
      [{ ...put, field: 'attending', holder: mira, value: met }, 422],
      [{ ...put, field: 'member', holder: mira, value: org }, 422],
      [{ do: 'take', field: 'project', holder: pack, value: home }, 422],
      // Jobs at another place than the step says.
      [
        {
          ...put,
          field: 'works-at',
          holder: mira,
          value: org,
          jobs: [{ at: 0, role: { organisationId: home.id } }],
        },
        422,
      ],
      [{ ...put, field: 'note-on', holder: { type: 'note', id: mira.id }, value: org }, 404],
      [
        { do: 'link', relationId: mira.id, from: mira, to: mira, note: null, createdAt: at(1) },
        422,
      ],
      [{ do: 'anything' }, 400],
    ]
    for (const [step, status] of steps) {
      const res = await tryPost(ctx, '/api/v1/connections/undo', { steps: [step] })
      expect(res.statusCode, `${JSON.stringify(step)} ${res.body}`).toBe(status)
    }
    // All or nothing: a good step before a bad one is not kept.
    const mixed = await tryPost(ctx, '/api/v1/connections/undo', {
      steps: [{ ...put, field: 'member', holder: mira, value: home }, steps[0]![0]],
    })
    expect(mixed.statusCode).toBe(422)
    expect(await everything(ctx)).toEqual(before)
  })

  it('a loop of tasks that wait is refused, and a link is never made later than now', async () => {
    const ctx = await setup()
    const home = await project(ctx, 'Move')
    const [pack, van] = [await task(ctx, home, 'Pack'), await task(ctx, home, 'Van')]
    const wait = (holder: End, value: End): UndoStep => ({
      do: 'put',
      field: 'waiting-on',
      holder,
      value,
      over: null,
    })
    await undo(ctx, [wait(pack, van)])
    await undo(ctx, [wait(van, pack)], 409)
    await undo(ctx, [
      {
        do: 'link',
        relationId: pack.id as never,
        from: pack,
        to: van,
        note: null,
        createdAt: at(99),
      },
    ])
    const { rows } = await ctx.db.execute(
      sql`select created_at <= ${NOW.toISOString()} as ok from relations`,
    )
    expect(rows).toEqual([{ ok: true }])
  })
})

describe('a series changed from a date on', () => {
  it('is connected and disconnected as one', async () => {
    const ctx = await setup()
    const [home, mira, chloe] = [
      await project(ctx, 'Move'),
      await person(ctx, 'Mira'),
      await person(ctx, 'Chloe'),
    ]
    const early = await meeting(ctx, {
      startsLocal: '2026-01-05T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      attendeeIds: [mira.id],
    })
    const res = await tryPost(ctx, `/api/v1/meetings/${early.id}/successors`, {
      from: '2026-05-04T09:00',
      title: 'After',
    })
    expect(res.statusCode, res.body).toBe(201)
    const late: End = { type: 'meeting', id: (res.json() as { meetingId: string }).meetingId }

    const joined = await connect(ctx, { from: home, to: late })
    const came = await connect(ctx, { from: early, to: chloe })
    const inProject = async () =>
      (
        await ctx.db.execute(
          sql`select count(*)::int as n from meetings where project_id is not null`,
        )
      ).rows
    expect(await inProject()).toEqual([{ n: 2 }])
    const gone = await disconnect(ctx, late, mira)
    expect(await rowOf(ctx, mira, late)).toBeUndefined()
    expect((await connections(ctx, mira)).total).toBe(0)
    await undo(ctx, gone.undo)
    expect((await connections(ctx, mira)).groups).toMatchObject([{ total: 1 }])
    await undo(ctx, joined.undo)
    await undo(ctx, came.undo)
    expect(await inProject()).toEqual([{ n: 0 }])
    expect((await connections(ctx, chloe)).total).toBe(0)
  })
})

const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000).toISOString()

/** All that connects things in the database, as it stands. */
async function everything(ctx: Harness) {
  const tables = [
    'relations',
    'person_projects',
    'person_roles',
    'meeting_attendees',
    'task_dependencies',
  ]
  const rows = await Promise.all(
    tables.map(
      async (t) => (await ctx.db.execute(sql.raw(`select * from ${t} order by 1, 2`))).rows,
    ),
  )
  const held = await ctx.db.execute(sql`
    select id, project_id, parent_id from tasks union all
    select id, project_id, null from meetings union all
    select id, anchor_id, null from notes order by 1`)
  return [...rows, held.rows]
}

describe('the address of a thing among the resources of another', () => {
  const urls = async (ctx: Harness, of: End) => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/resources?${new URLSearchParams(of)}`,
      headers: ctx.authed,
    })
    expect(res.statusCode, res.body).toBe(200)
    return (res.json() as { resources: { url: string }[] }).resources.map((r) => r.url)
  }

  it('gives way to the connection, goes with it, and stays where it is pinned', async () => {
    const ctx = await setup()
    const project: End = { type: 'project', id: await createProject(ctx, 'Atlas') }
    const person: End = { type: 'person', id: (await createPerson(ctx, { name: 'Sam' })).id }
    const [plain, address] = ['https://example.com/', `http://localhost:3302/people/${person.id}`]
    const back = `http://localhost:3302/projects/${project.id}`
    for (const [owner, url] of [
      [project, plain],
      [project, address],
      [person, back],
    ] as const) {
      await made(ctx, '/api/v1/resources', { owner, url })
    }
    expect(await urls(ctx, project)).toEqual([plain, address])

    // Taken back at once, everything is as it was.
    const first = await connect(ctx, { from: project, to: person, as: 'link' })
    expect(await urls(ctx, project)).toEqual([plain])
    expect(await urls(ctx, person)).toEqual([])
    await undo(ctx, first.undo)
    expect(await urls(ctx, project)).toEqual([plain, address])

    await connect(ctx, { from: project, to: person, as: 'link' })
    const gone = await disconnect(ctx, person, project)
    expect(await urls(ctx, project)).toEqual([plain])
    expect(await urls(ctx, person)).toEqual([])
    await undo(ctx, gone.undo)
    expect(await rowOf(ctx, project, person)).toBeDefined()

    const pinned = await made(ctx, '/api/v1/resources', { owner: project, url: address })
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/resources/${pinned}`,
      headers: ctx.authed,
      payload: { pinnedRank: 1 },
    })
    expect(await urls(ctx, project)).toEqual([plain, address])
    await disconnect(ctx, project, person)
    expect(await urls(ctx, project)).toEqual([plain, address])
  })
})
