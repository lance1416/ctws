import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type DeletedKind,
  type DeletionId,
  type ProjectId,
  RESTORABLE,
  type TaskId,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { type Step, upgraded } from '../../src/shell/deletions/upgrades'
import type { Group, Kept } from '../../src/shell/deletions/kept'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createReading,
  createTask,
} from '../helpers/builders'
import { ok, remove, restore } from '../helpers/deletions'
import { type Harness, setupWith } from '../helpers/harness'
import { inTeam, makeTeam } from '../helpers/teams'

/**
 * A copy waits 30 days for its restore, and the database may be another version by then. One copy
 * of each kind is saved here from every version that kept it differently, and each must still come
 * back on the newest database. A migration that renames, drops, splits or tightens a column that is
 * kept fails this until it has its step in `shell/deletions/upgrades.ts`; one that adds a column
 * needs a new copy: SAVE_COPIES=1 pnpm vitest run tests/shell/deletion-copies.test.ts
 */
const FOLDER = join(import.meta.dirname, '../fixtures/deletions')
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Saved = {
  type: DeletedKind
  objectId: string
  title: string
  facts: unknown
  kept: Kept
  things: { type: string; id: string }[]
}

/** One of each kind, with everything that a delete of it can take: returns its address. */
const MAKE: Partial<Record<Exclude<DeletedKind, 'team'>, (ctx: Harness) => Promise<string>>> = {
  task: async (ctx) => `/tasks/${await taskIn(ctx, await createProject(ctx, 'Flat'))}`,
  reading: async (ctx) => {
    const { id } = await createReading(ctx)
    await ok(ctx, 'PATCH', `/reading/${id}`, { projectId: await createProject(ctx) })
    return `/reading/${id}`
  },
  note: async (ctx) => {
    const { id: folderId } = await ok(ctx, 'POST', '/notes/folders', { name: 'Talks' })
    const { id } = await ok(ctx, 'POST', '/notes', { title: 'Packing', body: 'Tape', folderId })
    await ok(ctx, 'PATCH', `/notes/${id}`, { pinned: true })
    return `/notes/${id}`
  },
  folder: async (ctx) => {
    const { id } = await ok(ctx, 'POST', '/notes/folders', { name: 'Talks' })
    await ok(ctx, 'POST', '/notes/folders', { name: 'Ideas', parentId: id })
    await ok(ctx, 'POST', '/notes', { body: 'In it', folderId: id })
    return `/notes/folders/${id}`
  },
  project: async (ctx) => {
    const project = await createProject(ctx, 'Flat')
    const { stages } = await ok(ctx, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: 'Booked' }],
    })
    await ok(ctx, 'PUT', `/projects/${project}/weeks/2026-12-28`, { line: 'Keys on Friday' })
    const task = await taskIn(ctx, project)
    await ok(ctx, 'PATCH', `/tasks/${task}`, { stageId: stages[0].id })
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
    return `/projects/${project}`
  },
  person: async (ctx) => {
    const project = await createProject(ctx, 'Flat')
    const firm = await createOrganisation(ctx, { name: 'Marsh Lane' })
    const { circles } = await ok(ctx, 'PUT', '/people/circles', { circles: [{ name: 'Flat' }] })
    const lena = await createPerson(ctx, {
      name: 'Lena Fischer',
      projectIds: [project],
      circleIds: [circles[0].id],
    })
    await ok(ctx, 'PATCH', `/people/${lena.id}`, {
      aliases: [{ name: 'Lenchen' }],
      channels: [{ kind: 'email', value: 'lena@example.org' }],
    })
    await ok(ctx, 'PUT', `/people/${lena.id}/roles`, { roles: [{ organisationId: firm.id }] })
    await createMeeting(ctx, { title: 'Viewing', attendeeIds: [lena.id] })
    return `/people/${lena.id}`
  },
  organisation: async (ctx) => {
    const firm = await createOrganisation(ctx, { name: 'Marsh Lane' })
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    await ok(ctx, 'PUT', `/people/${lena.id}/roles`, { roles: [{ organisationId: firm.id }] })
    return `/organisations/${firm.id}`
  },
  communication: async (ctx) => {
    const { id } = await ok(ctx, 'POST', '/communication', {
      direction: 'sent',
      channel: 'email',
      subject: 'Keys',
      parties: [{ type: 'address', address: 'a@example.org', role: 'to' }],
    })
    return `/communication/${id}`
  },
  meeting: async (ctx) => {
    const [gone, lena] = [
      await createPerson(ctx, { name: 'Tom Okafor' }),
      await createPerson(ctx, { name: 'Lena Fischer' }),
    ]
    const { meetingId } = await createMeeting(ctx, {
      title: 'Review',
      startsLocal: '2026-12-01T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
      attendeeIds: [gone.id, lena.id],
    })
    await ctx.db.execute(sql`
      insert into meeting_members (workspace_id, meeting_id, user_id)
      select m.workspace_id, m.id, w.user_id
      from meetings m join workspace_members w on w.workspace_id = m.workspace_id`)
    await ok(ctx, 'DELETE', `/meetings/${meetingId}/occurrences/2027-01-05T09:00`)
    await ok(ctx, 'DELETE', `/people/${gone.id}`)
    return `/meetings/${meetingId}`
  },
  resource: async (ctx) => {
    const project = await createProject(ctx, 'Flat')
    const { id } = await ok(ctx, 'POST', '/resources', {
      owner: { type: 'project', id: project },
      url: 'https://example.com/',
      name: 'Plan',
    })
    return `/resources/${id}`
  },
}

/**
 * What a copy needs to find there beside what it holds: the id it has for it, and the id of one
 * made now.
 */
const THERE: Partial<
  Record<DeletedKind, (ctx: Harness, saved: Saved) => Promise<[string, string]>>
> = {
  // A job is a person's: without them it does not come back.
  organisation: async (ctx, saved) => [
    String(rowOf(saved, 'person_roles').person_id),
    (await createPerson(ctx, { name: 'Lena Fischer' })).id,
  ],
  // A web link needs the page it was on.
  resource: async (ctx, saved) => [
    String(rowOf(saved, 'resources').owner_id),
    await createProject(ctx, 'Flat'),
  ],
  // A team stays where it is, closed.
  team: async (ctx, saved) => {
    const team = await makeTeam(ctx, ctx, saved.title)
    await ctx.db.execute(
      sql`update workspaces set deleted_until = '2027-01-27T23:59:59Z' where id = ${team}`,
    )
    return [saved.objectId, team]
  },
}

const rowOf = (saved: Saved, table: string) =>
  saved.kept.rows.find((g) => g.table === table)!.rows[0]!

async function taskIn(ctx: Harness, project: ProjectId): Promise<TaskId> {
  const repeat = { kind: 'rule' as const, rule: 'FREQ=MONTHLY;BYMONTHDAY=28' }
  const root = await createTask(ctx, project, 'Move')
  const [a, b] = [
    await createTask(ctx, project, 'Pay the rent', root, {
      scheduledOn: '2026-12-28',
      dueAt: '2026-12-28T16:00:00Z',
      repeat,
    }),
    await createTask(ctx, project, 'Pack', root),
  ]
  await ok(ctx, 'PATCH', `/tasks/${a}`, { status: 'done' })
  await ok(ctx, 'PUT', `/tasks/${b}/dependencies/${a}`)
  await ok(ctx, 'POST', '/relations', {
    from: { type: 'task', id: a },
    to: { type: 'task', id: b },
    note: 'first this',
  })
  await ok(ctx, 'PATCH', `/tasks/${b}`, { notes: `After [@rent](ctws://task/${a}).` })
  await ok(ctx, 'POST', '/resources', {
    owner: { type: 'task', id: root },
    url: 'https://example.com/',
    name: 'Plan',
  })
  await ok(ctx, 'PUT', `/reminders/task/${b}`, { onDay: '2027-01-02', why: 'boxes' })
  await ctx.db.execute(sql`
      insert into save_marks (workspace_id, editor, save, wrote)
      select workspace_id, 'editor-1', 7, id from tasks where id = ${b}`)
  await ctx.db.execute(sql`
      insert into unlinked_dismissed
        (workspace_id, target_type, target_id, source_type, source_id, excerpt, created_at)
      select workspace_id, 'task', ${a}, 'task', id, 'the rent', created_at
      from tasks where id = ${b}`)
  return root
}

const NO_WORKSPACE = '00000000-0000-7000-8000-000000000000'
/** The account, which what it made and where it takes part name. */
const NO_USER = '00000000-0000-7000-8000-000000000001'
/** What a saved copy has in place of the ids of its account and workspace, and those. */
async function placesOf(ctx: Harness): Promise<[placeholder: string, id: string][]> {
  const me = await ok<{ id: string; workspaceId: string }>(ctx, 'GET', '/auth/me')
  return [
    [NO_WORKSPACE, me.workspaceId],
    [NO_USER, me.id],
  ]
}

async function setup() {
  return setupWith(cleanups, undefined, {
    clock: () => new Date('2026-12-28T09:00:00Z'),
    env: { teams: true },
  })
}

/** A team is not deleted by its address. */
async function removeTeam(ctx: Harness): Promise<DeletionId> {
  const team = inTeam(ctx, await makeTeam(ctx, ctx, 'Marsh Lane'))
  return (await ok(team, 'POST', '/teams/this/remove', { name: 'Marsh Lane' })).undo.deletionId
}

/** The copy the delete of now makes. */
async function copyOf(ctx: Harness, kind: DeletedKind): Promise<{ id: DeletionId; saved: Saved }> {
  const id = kind === 'team' ? await removeTeam(ctx) : await remove(ctx, await MAKE[kind]!(ctx))
  const { rows } = await ctx.db.execute(sql`
    select object_type as type, object_id as "objectId", title, facts, kept,
      (select coalesce(jsonb_agg(jsonb_build_object('type', object_type, 'id', object_id)), '[]')
       from tombstones where deletion_id = d.id) as things
    from deletions d where id = ${id}`)
  let text = JSON.stringify(rows[0])
  for (const [placeholder, own] of await placesOf(ctx)) text = text.replaceAll(own, placeholder)
  return { id, saved: JSON.parse(text) as Saved }
}

/** That of its newest rows; 0 for a team, whose copy has none. */
const schemaOf = (saved: Saved) => Math.max(0, ...saved.kept.rows.map((g) => g.schema))
/** Its tables and their columns, by name. */
const shapeOf = (saved: Saved) =>
  Object.fromEntries(
    saved.kept.rows.map((g) => [g.table, Object.keys(g.rows[0]!).sort()] as const).sort(),
  )

const files = existsSync(FOLDER) ? readdirSync(FOLDER).filter((f) => f.endsWith('.json')) : []
const read = (file: string) => JSON.parse(readFileSync(join(FOLDER, file), 'utf8')) as Saved
const newest = (kind: DeletedKind) =>
  files
    .map(read)
    .filter((s) => s.type === kind)
    .sort((a, b) => schemaOf(b) - schemaOf(a))[0]

describe.each([...RESTORABLE])('a saved copy of a %s', (kind) => {
  it('is there as the delete of now writes it', async () => {
    const { saved } = await copyOf(await setup(), kind)
    if (process.env.SAVE_COPIES) {
      mkdirSync(FOLDER, { recursive: true })
      const name = `${kind}-${String(schemaOf(saved)).padStart(4, '0')}.json`
      writeFileSync(join(FOLDER, name), `${JSON.stringify(saved, null, 2)}\n`)
      return
    }
    const last = newest(kind)
    expect(last, 'save one: the command is above').toBeDefined()
    expect(shapeOf(last!), 'its tables changed: save a new one').toEqual(shapeOf(saved))
  })
})

/** Tables that point at a kept one and need no copy, each with its reason. */
const NOT_KEPT: Partial<Record<DeletedKind, readonly string[]>> = {}

describe.each([...RESTORABLE])('the tables that point at those of a %s', (kind) => {
  it('are all copied: a new child table goes with its row, unseen by any other test', async () => {
    const ctx = await setup()
    const { saved } = await copyOf(ctx, kind)
    const copied = [...saved.kept.rows, ...saved.kept.changed].map((g) => g.table)
    const own = saved.kept.rows.map((g) => g.table)
    const { rows } = await ctx.db.execute(sql`
      select distinct c.conrelid::regclass::text as "table" from pg_constraint c
      where c.contype = 'f' and c.confrelid::regclass::text = any(${sql.param(own)}::text[])`)
    const missing = rows
      .map((r) => (r as { table: string }).table)
      .filter((t) => !copied.includes(t) && !NOT_KEPT[kind]?.includes(t))
    expect(missing).toEqual([])
  })
})

describe('every copy saved before', () => {
  it.each(files)('%s comes back on the database of now', async (file) => {
    const ctx = await setup()
    const places = await placesOf(ctx)
    const workspaceId = places[0]![1]
    let text = JSON.stringify(read(file))
    for (const place of places) text = text.replaceAll(...place)
    const needs = await THERE[read(file).type]?.(ctx, read(file))
    if (needs) text = text.replaceAll(...needs)
    const saved = JSON.parse(text) as Saved
    const id = '019f0000-0000-7000-8000-0000000000aa' as DeletionId
    await ctx.db.execute(sql`
      insert into deletions
        (id, workspace_id, object_type, object_id, title, deleted_at, until, facts, kept)
      values (${id}, ${workspaceId}, ${saved.type}, ${saved.objectId}, ${saved.title},
        '2026-12-28T09:00:00Z', '2027-01-27T23:59:59Z', ${JSON.stringify(saved.facts)}::jsonb,
        ${JSON.stringify(saved.kept)}::jsonb)`)
    for (const thing of saved.things) {
      await ctx.db.execute(sql`
        insert into tombstones
          (workspace_id, object_type, object_id, title, deleted_at, place, deletion_id)
        values (${workspaceId}, ${thing.type}, ${thing.id}, '', '2026-12-28T09:00:00Z', '{}', ${id})`)
    }
    expect((await restore(ctx, id)).title).toBe(saved.title)
    // Nothing it held is lost on the way: as many rows in each table as the copy has now.
    const kept = upgraded(saved.kept).rows
    const { rows: outward } = await ctx.db.execute(sql`
      select distinct conrelid::regclass::text as name from pg_constraint
      where contype = 'f' and confdeltype = 'c' and confrelid::regclass::text <> 'workspaces'
        and confrelid::regclass::text <> 'workspace_members'
        and confrelid::regclass::text <> all(${sql.param(kept.map((g) => g.table))}::text[])`)
    // One that also belongs to a thing outside the copy, as a person's project does, needs that.
    const open = new Set(outward.map((r) => (r as { name: string }).name))
    for (const { table, rows } of kept) {
      if (open.has(table)) continue
      const { rows: found } = await ctx.db.execute(
        // The database is this test's own, and a child table has no workspace of its own.
        sql.raw(`select count(*)::int as n from ${table}`),
      )
      expect((found[0] as { n: number }).n, table).toBeGreaterThanOrEqual(rows.length)
    }
  })
})

describe('the steps of later migrations', () => {
  const group: Group = { schema: 73, table: 'tasks', rows: [{ id: 'x', rank: 'a0' }] }
  const kept: Kept = { rows: [group], changed: [], made: [group], files: [] }

  it('are run in order, for what was saved before each', () => {
    const steps: Record<number, Step> = {
      75: {
        rows: (g) => [
          {
            ...g,
            rows: g.rows.map(({ position, ...r }: any) => ({ ...r, position: `${position}!` })),
          },
        ],
      },
      74: {
        rows: (g) => [
          { ...g, rows: g.rows.map(({ rank, ...r }: any) => ({ ...r, position: rank })) },
        ],
      },
    }
    expect(upgraded(kept, steps).rows[0]!.rows).toEqual([{ id: 'x', position: 'a0!' }])
    expect(upgraded(kept, steps).made[0]!.rows).toEqual([{ id: 'x', position: 'a0!' }])
    // Handed to another copy and read again there, it has no step twice.
    expect(upgraded(upgraded(kept, steps), steps)).toEqual(upgraded(kept, steps))
    const later = { ...kept, rows: [{ ...group, schema: 75 }] }
    expect(upgraded(later, steps).rows[0]!.rows).toEqual(group.rows)
  })
})
