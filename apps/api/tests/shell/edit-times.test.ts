import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createTask,
} from '../helpers/builders'
import { ok, remove, restore } from '../helpers/deletions'
import { type Harness, setupWith } from '../helpers/harness'

/** A delete and its restore write nothing: what stays keeps the time it was last edited. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const times = async (ctx: Harness) =>
  (
    await ctx.db.execute(sql`
      select 'note' as kind, id, updated_at from notes
      union all select 'task', id, updated_at from tasks
      order by 1, 2`)
  ).rows

const THINGS: [string, string, (ctx: Harness) => Promise<string>][] = [
  ['person', '/people', async (ctx) => (await createPerson(ctx)).id],
  [
    'organisation',
    '/organisations',
    async (ctx) => (await createOrganisation(ctx, { name: 'Acme' })).id,
  ],
  ['project', '/projects', (ctx) => createProject(ctx, 'Flat')],
  ['task', '/tasks', async (ctx) => createTask(ctx, await createProject(ctx), 'Slides')],
  ['meeting', '/meetings', async (ctx) => (await createMeeting(ctx)).meetingId],
]

describe('the edit times of what stays', () => {
  it.each(THINGS)('are not moved by the delete or the restore of a %s', async (type, url, make) => {
    let now = new Date('2026-12-20T09:00:00Z')
    const ctx = await setupWith(cleanups, undefined, { clock: () => now })
    const id = await make(ctx)
    const mention = `About [@it](ctws://${type}/${id}).`
    // No note hangs on a task.
    if (type !== 'task') await ok(ctx, 'POST', '/notes', { body: 'On it', anchor: { type, id } })
    await ok(ctx, 'POST', '/notes', { body: mention })
    const elsewhere = await createProject(ctx, 'Else')
    await ok(ctx, 'PATCH', `/tasks/${await createTask(ctx, elsewhere, 'Call')}`, { notes: mention })
    const before = (await times(ctx)).filter((r) => (r as { id: string }).id !== id)
    now = new Date('2026-12-28T09:00:00Z')
    const deletion = await remove(ctx, `${url}/${id}`)
    expect.soft(await times(ctx)).toEqual(before)
    await restore(ctx, deletion)
    expect((await times(ctx)).filter((r) => (r as { id: string }).id !== id)).toEqual(before)
  })
})
