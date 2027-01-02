import { DELETION_REFUSALS, type DeletionId, RESTORABLE } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { apiModules } from '../../src/modules'
import { deletions as table } from '../../src/shell/deletions/tables'
import { projectRestorable } from '../../src/shell/projects'
import { resourceRestorable } from '../../src/shell/resources'
import { sweepDeletions } from '../../src/shell/deletions'
import { teamRestorable } from '../../src/shell/teams'
import { createChain, createProject, createTask } from '../helpers/builders'
import { listed, ok, remove, restore, send } from '../helpers/deletions'
import { type Harness, secondUser, setupWith } from '../helpers/harness'

/** What was deleted lately: the list, its days, and what deleting for ever leaves. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const START = '2026-12-28T09:00:00Z'

async function setup(at = START, timezone = 'Europe/London') {
  let now = new Date(at)
  const ctx = await setupWith(cleanups, undefined, {
    clock: () => now,
    timezone,
    env: { sessionTtlDays: 400 },
  })
  return { ctx, at: (next: string) => void (now = new Date(next)), now: () => now }
}

const refusalOf = async (ctx: Harness, method: 'POST' | 'DELETE', url: string) => {
  const res = await send(ctx, method, url)
  return [res.statusCode, res.json().type]
}
const restoring = (ctx: Harness, id: DeletionId) =>
  refusalOf(ctx, 'POST', `/deletions/${id}/restore`)

const tombstone = (ctx: Harness, id: string) => ok(ctx, 'GET', `/tombstones/task/${id}`)

describe('the kinds that can be brought back', () => {
  it('are those that a delete may promise', () => {
    const names = null as never
    const kinds = [
      projectRestorable,
      resourceRestorable(names),
      teamRestorable,
      ...apiModules({}).flatMap((m) => m.restorables?.(names) ?? []),
    ]
    expect(kinds.map((k) => k.type).sort()).toEqual([...RESTORABLE].sort())
  })
})

describe('the list of what was deleted', () => {
  it('has the newest first, what each was, and where', async () => {
    const { ctx, at } = await setup()
    const project = await createProject(ctx, 'Move to Hackney')
    const [root, child] = await createChain(ctx, project, 3)
    const other = await createTask(ctx, project, 'Call the bank')
    const under = await remove(ctx, `/tasks/${child}`)
    at('2026-12-28T10:00:00Z')
    const last = await remove(ctx, `/tasks/${other}`)

    const list = await listed(ctx)
    expect(list).toMatchObject({
      total: 2,
      all: 2,
      newest: '2026-12-28T10:00:00.000Z',
      kinds: [{ type: 'task', count: 2 }],
    })
    expect(list.deletions).toEqual([
      expect.objectContaining({
        id: last,
        type: 'task',
        objectId: other,
        title: 'Call the bank',
        in: { type: 'project', id: project, title: 'Move to Hackney' },
        tasks: 0,
        people: 0,
        meeting: null,
        message: null,
        square: null,
        until: '2027-01-27T23:59:59.999Z',
        daysLeft: 30,
      }),
      expect.objectContaining({
        id: under,
        title: 'n1',
        in: { type: 'task', id: root, title: 'n0' },
        tasks: 1,
      }),
    ])
  })

  it('is searched by name and filtered by kind, and says how many there are in all', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    await remove(ctx, `/tasks/${await createTask(ctx, project, 'Pay 100% of it')}`)
    await remove(ctx, `/tasks/${await createTask(ctx, project, 'Pack')}`)
    const found = await listed(ctx, `?q=${encodeURIComponent('100%')}`)
    expect(found.deletions.map((d) => d.title)).toEqual(['Pay 100% of it'])
    expect(found).toMatchObject({ total: 1, all: 2, newest: '2026-12-28T09:00:00.000Z' })
    expect(await listed(ctx, '?type=note')).toMatchObject({ deletions: [], total: 0, all: 2 })
  })

  it('is read a page at a time, with none twice', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    for (const title of ['a', 'b', 'c']) {
      await remove(ctx, `/tasks/${await createTask(ctx, project, title)}`)
    }
    const first = await listed(ctx, '?limit=2')
    const next = await listed(ctx, `?limit=2&cursor=${encodeURIComponent(first.page.nextCursor!)}`)
    expect(next.page.nextCursor).toBeNull()
    const titles = [...first.deletions, ...next.deletions].map((d) => d.title)
    expect(titles.sort()).toEqual(['a', 'b', 'c'])
    expect(first.total).toBe(3)
  })

  it('is the workspace’s own, and so is all that is done to it', async () => {
    const { ctx } = await setup()
    const id = await remove(
      ctx,
      `/tasks/${await createTask(ctx, await createProject(ctx), 'Mine')}`,
    )
    const other = await secondUser(ctx)
    expect((await listed(other)).all).toBe(0)
    expect((await send(other, 'POST', `/deletions/${id}/restore`)).statusCode).toBe(404)
    expect((await send(other, 'DELETE', `/deletions/${id}`)).statusCode).toBe(404)
    await ok(other, 'DELETE', `/deletions?upTo=${START}&count=5`)
    expect((await listed(ctx)).all).toBe(1)
  })
})

describe('the days it can be brought back', () => {
  it('end with the account’s thirtieth day, where the clocks change in between too', async () => {
    // New York leaves summer time on 1 November.
    const { ctx, at } = await setup('2026-10-20T13:00:00Z', 'America/New_York')
    const project = await createProject(ctx)
    const [a, b] = [await createTask(ctx, project, 'a'), await createTask(ctx, project, 'b')]
    const [first, second] = [await remove(ctx, `/tasks/${a}`), await remove(ctx, `/tasks/${b}`)]
    expect((await listed(ctx)).deletions[0]).toMatchObject({
      until: '2026-11-20T04:59:59.999Z',
      daysLeft: 30,
    })
    at('2026-11-19T04:59:00Z')
    expect((await listed(ctx)).deletions[0]!.daysLeft).toBe(1)
    at('2026-11-20T04:59:00Z')
    expect((await listed(ctx)).deletions[0]!.daysLeft).toBe(0)
    expect((await restore(ctx, first)).title).toBe('a')

    at('2026-11-20T05:00:00Z')
    expect((await listed(ctx)).all).toBe(0)
    expect((await tombstone(ctx, b)).restore).toBeNull()
    expect(await restoring(ctx, second)).toEqual([409, DELETION_REFUSALS.expired])
  })

  it('take the copy and the names with them, and later the row', async () => {
    const { ctx, at, now } = await setup()
    const project = await createProject(ctx)
    const back = await createTask(ctx, project, 'Back')
    const id = await remove(ctx, `/tasks/${await createTask(ctx, project, 'Gone')}`)
    await restore(ctx, await remove(ctx, `/tasks/${back}`))
    const rows = async () => (await ctx.db.select().from(table)).map((r) => [r.title, r.kept])
    await sweepDeletions(ctx.db, now())
    expect((await rows()).map(([title]) => title).sort()).toEqual(['', 'Gone'])

    at('2027-01-28T00:00:00Z')
    await sweepDeletions(ctx.db, now())
    expect(await rows()).toEqual([['', null]])
    expect(await restoring(ctx, id)).toEqual([409, DELETION_REFUSALS.expired])

    at('2027-02-28T00:00:00Z')
    await sweepDeletions(ctx.db, now())
    expect(await rows()).toEqual([])
    expect((await send(ctx, 'POST', `/deletions/${id}/restore`)).statusCode).toBe(404)
  })

  it('end in every other workspace when one of them fails', async () => {
    const { ctx, at, now } = await setup()
    const all = [ctx, await secondUser(ctx), await secondUser(ctx, 'third@example.com')]
    const ids = []
    for (const who of all) {
      const task = await createTask(who, await createProject(who), 'Gone')
      ids.push(await remove(who, `/tasks/${task}`))
    }
    // No way leads to this: a copy whose clean-up the database refuses, whichever is the first.
    await ctx.db.execute(
      sql.raw(`
      create function refuse() returns trigger language plpgsql as $$
        begin raise 'not this one'; end $$;
      create trigger refuse before update on deletions
        for each row when (old.id = '${ids[0]}'::uuid) execute function refuse()`),
    )
    at('2027-01-28T00:00:00Z')
    await expect(sweepDeletions(ctx.db, now())).rejects.toThrow('1 of 3')
    const left = async () =>
      (await ctx.db.select().from(table)).filter((r) => r.kept !== null).map((r) => r.id)
    expect(await left()).toEqual([ids[0]])
    // The bare rows go all the same, and not one whose copy is still to be looked at.
    at('2027-02-28T00:00:00Z')
    await expect(sweepDeletions(ctx.db, now())).rejects.toThrow('1 of 1')
    expect((await ctx.db.select().from(table)).map((r) => r.id)).toEqual([ids[0]])
  })
})

describe('a restore asked for twice', () => {
  it('answers the second time as the first', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const id = await remove(ctx, `/tasks/${await createTask(ctx, project, 'Pack')}`)
    const first = await restore(ctx, id)
    expect(await restore(ctx, id)).toEqual(first)
    expect((await listed(ctx)).all).toBe(0)
  })

  it('is refused once the thing was deleted again, by what became of that', async () => {
    const { ctx } = await setup()
    const task = await createTask(ctx, await createProject(ctx), 'Pack')
    const old = await remove(ctx, `/tasks/${task}`)
    await restore(ctx, old)
    const newer = await remove(ctx, `/tasks/${task}`)
    expect(await restoring(ctx, old)).toEqual([409, DELETION_REFUSALS.deletedAgain])
    expect(await refusalOf(ctx, 'DELETE', `/deletions/${old}`)).toEqual([
      409,
      DELETION_REFUSALS.deletedAgain,
    ])
    await ok(ctx, 'DELETE', `/deletions/${newer}`)
    expect((await send(ctx, 'POST', `/deletions/${old}/restore`)).statusCode).toBe(404)
  })

  it('is one restore when both come at once', async () => {
    const { ctx } = await setup()
    const task = await createTask(ctx, await createProject(ctx), 'Pack')
    const id = await remove(ctx, `/tasks/${task}`)
    const both = await Promise.all([restore(ctx, id), restore(ctx, id)])
    expect(both[0]).toEqual(both[1])
  })
})

describe('deleting for ever', () => {
  it('leaves only that something was deleted, its name nowhere', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx, 'Flat')
    const [root, child, leaf] = await createChain(ctx, project, 3)
    const inner = await remove(ctx, `/tasks/${leaf}`)
    const outer = await remove(ctx, `/tasks/${root}`)
    expect((await tombstone(ctx, child!)).restore.with).toEqual({
      type: 'task',
      id: root,
      title: 'n0',
    })
    await ok(ctx, 'DELETE', `/deletions/${outer}`)
    for (const id of [root!, child!]) {
      expect(await tombstone(ctx, id)).toMatchObject({
        title: '',
        restore: null,
        place: { projectName: null, parentId: null, path: [] },
      })
    }
    expect((await tombstone(ctx, leaf!)).place.path).toEqual([])
    expect((await listed(ctx)).deletions).toEqual([
      expect.objectContaining({
        id: inner,
        title: 'n2',
        in: expect.objectContaining({ title: '' }),
      }),
    ])
    expect((await send(ctx, 'POST', `/deletions/${outer}/restore`)).statusCode).toBe(404)
    expect((await send(ctx, 'DELETE', `/deletions/${outer}`)).statusCode).toBe(404)
  })

  it('is refused for one that is back', async () => {
    const { ctx } = await setup()
    const task = await createTask(ctx, await createProject(ctx), 'Pack')
    const id = await remove(ctx, `/tasks/${task}`)
    await restore(ctx, id)
    expect(await refusalOf(ctx, 'DELETE', `/deletions/${id}`)).toEqual([
      409,
      DELETION_REFUSALS.isBack,
    ])
    expect((await ok(ctx, 'GET', `/tasks/${task}`)).title).toBe('Pack')
  })
})

describe('emptying the list', () => {
  it('takes what the person was asked about, and not what came later', async () => {
    const { ctx, at } = await setup()
    const project = await createProject(ctx)
    const one = async (title: string) =>
      remove(ctx, `/tasks/${await createTask(ctx, project, title)}`)
    await one('a')
    at('2026-12-28T09:00:00.123Z')
    await one('b')
    const { newest, all } = await listed(ctx, '?q=a')
    at('2026-12-28T09:05:00Z')
    await one('c')
    expect(await ok(ctx, 'DELETE', `/deletions?upTo=${newest}&count=${all}`)).toEqual({ count: 2 })
    expect((await listed(ctx)).deletions.map((d) => d.title)).toEqual(['c'])
  })

  it('takes nothing when a slow delete has put more there than was asked about', async () => {
    const { ctx, at } = await setup()
    const project = await createProject(ctx)
    const late = await createTask(ctx, project, 'late')
    at('2026-12-28T09:02:00Z')
    await remove(ctx, `/tasks/${await createTask(ctx, project, 'seen')}`)
    const { newest, all } = await listed(ctx)
    // Begun before the one that was seen, and there only now.
    at('2026-12-28T09:01:00Z')
    await remove(ctx, `/tasks/${late}`)
    expect(await refusalOf(ctx, 'DELETE', `/deletions?upTo=${newest}&count=${all}`)).toEqual([
      409,
      DELETION_REFUSALS.moreThanAsked,
    ])
    expect((await listed(ctx)).all).toBe(2)
  })

  it('and a restore at the same moment do one or the other, whole', async () => {
    const { ctx } = await setup()
    const project = await createProject(ctx)
    const tasks = await Promise.all([1, 2, 3, 4].map((n) => createTask(ctx, project, `t${n}`)))
    const ids: DeletionId[] = []
    for (const t of tasks) ids.push(await remove(ctx, `/tasks/${t}`))
    const [emptied, ...restored] = await Promise.all([
      send(ctx, 'DELETE', `/deletions?upTo=${START}&count=4`),
      ...ids.map((id) => send(ctx, 'POST', `/deletions/${id}/restore`)),
    ])
    const back = restored.filter((r) => r.statusCode === 200).length
    expect(restored.every((r) => [200, 404].includes(r.statusCode))).toBe(true)
    expect(emptied!.json()).toEqual({ count: 4 - back })
    const { rows } = await ctx.db.execute(sql`select count(*)::int as n from tasks`)
    expect(rows[0]).toEqual({ n: back })
  })
})
