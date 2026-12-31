import { DELETION_REFUSALS } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createProject, createTask } from '../helpers/builders'
import { listed, ok, remove, restore, send } from '../helpers/deletions'
import { type Harness, setupWith } from '../helpers/harness'
import { everything } from '../helpers/snapshot'

/** A web link brought back onto the page it was on. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const NOW = new Date('2026-12-28T09:00:00Z')
const setup = () => setupWith(cleanups, undefined, { clock: () => NOW })
const task = (id: string) => ({ type: 'task' as const, id })
const project = (id: string) => ({ type: 'project' as const, id })

const add = (ctx: Harness, owner: object, url = 'https://example.com/report') =>
  ok<{ id: string }>(ctx, 'POST', '/resources', { owner, url, name: 'Survey report' })

/** All of it but the ids of the log's lines: the link is logged as added again. */
async function all(ctx: Harness) {
  const { events = [], ...rest } = await everything(ctx)
  return { ...rest, events: events.map((line) => line.replace(/"id": "[^"]+", /, '')).sort() }
}

async function made(ctx: Harness) {
  const home = await createProject(ctx, 'Move to Hackney')
  const call = await createTask(ctx, home, 'Call the agent')
  const link = await add(ctx, task(call))
  // Its picture, as the store would hold it.
  await ctx.db.execute(sql`
    insert into files (id, workspace_id, key, created_at)
    select '019f0000-0000-7000-8000-0000000000f2', workspace_id, 'k/2', ${NOW.toISOString()}
    from resources where id = ${link.id}`)
  await ctx.db.execute(sql`
    update resources set icon_id = '019f0000-0000-7000-8000-0000000000f2' where id = ${link.id}`)
  return { home, call, link }
}

describe('a web link brought back', () => {
  it('is as before, with its picture', async () => {
    const ctx = await setup()
    const { link } = await made(ctx)
    const before = await all(ctx)
    const id = await remove(ctx, `/resources/${link.id}`)
    expect((await listed(ctx)).deletions[0]).toMatchObject({
      type: 'resource',
      title: 'Survey report',
      in: { type: 'task', title: 'Call the agent' },
    })
    expect(await restore(ctx, id)).toMatchObject({ type: 'resource', title: 'Survey report' })
    expect(await all(ctx)).toEqual(before)
  })

  it('that was added again is there once', async () => {
    const ctx = await setup()
    const { call, link } = await made(ctx)
    const id = await remove(ctx, `/resources/${link.id}`)
    await add(ctx, task(call))
    await restore(ctx, id)
    const { rows } = await ctx.db.execute(sql`select id from resources`)
    expect(rows).toEqual([{ id: link.id }])
  })

  it('gives up a number key that is taken now', async () => {
    const ctx = await setup()
    const home = await createProject(ctx, 'Move to Hackney')
    const link = await add(ctx, project(home))
    await ok(ctx, 'PATCH', `/resources/${link.id}`, { pinnedRank: 1 })
    const id = await remove(ctx, `/resources/${link.id}`)
    const other = await add(ctx, project(home), 'https://example.com/other')
    await ok(ctx, 'PATCH', `/resources/${other.id}`, { pinnedRank: 1 })
    await restore(ctx, id)
    const { rows } = await ctx.db.execute(
      sql`select id, pinned_rank from resources where id = ${link.id}`,
    )
    expect(rows).toEqual([{ id: link.id, pinned_rank: null }])
  })

  it('waits for its page, when that is deleted too', async () => {
    const ctx = await setup()
    const { call, link } = await made(ctx)
    const before = await all(ctx)
    const one = await remove(ctx, `/resources/${link.id}`)
    const page = await remove(ctx, `/tasks/${call}`)
    const early = await send(ctx, 'POST', `/deletions/${one}/restore`)
    expect(early.json()).toMatchObject({
      type: DELETION_REFUSALS.ownerDeleted,
      title: 'Restore Call the agent first.',
    })
    await restore(ctx, page)
    await restore(ctx, one)
    expect(await all(ctx)).toEqual(before)
  })

  it('does not call a page by a name it has not', async () => {
    const ctx = await setup()
    const note = await ok<{ id: string }>(ctx, 'POST', '/notes', { body: '' })
    const link = await add(ctx, { type: 'note', id: note.id })
    const one = await remove(ctx, `/resources/${link.id}`)
    await remove(ctx, `/notes/${note.id}`)
    const res = await send(ctx, 'POST', `/deletions/${one}/restore`)
    expect(res.json()).toMatchObject({
      type: DELETION_REFUSALS.ownerDeleted,
      title: 'Restore the page it was on first.',
    })
  })

  it('has no page to go to when that is gone for good', async () => {
    const ctx = await setup()
    const { call, link } = await made(ctx)
    const one = await remove(ctx, `/resources/${link.id}`)
    const page = await remove(ctx, `/tasks/${call}`)
    await ok(ctx, 'DELETE', `/deletions/${page}`)
    const res = await send(ctx, 'POST', `/deletions/${one}/restore`)
    expect(res.json()).toMatchObject({ type: DELETION_REFUSALS.ownerGone })
  })
})
