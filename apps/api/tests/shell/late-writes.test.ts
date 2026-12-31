import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson, createProject, createTask } from '../helpers/builders'
import { ok, remove, send } from '../helpers/deletions'
import { type Harness, setupWith } from '../helpers/harness'

/** A reminder set while the delete of its thing is under way: the thing is gone when its turn comes. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})
const setup = () =>
  setupWith(cleanups, undefined, { clock: () => new Date('2026-12-01T09:00:00Z') })

type Write = (ctx: Harness, task: string) => ReturnType<typeof send>
const WRITES: Record<string, Write> = {
  'a reminder': (ctx, task) =>
    send(ctx, 'PUT', `/reminders/task/${task}`, { onDay: '2027-01-05', why: 'late' }),
  'a reminder done': (ctx, task) => send(ctx, 'DELETE', `/reminders/task/${task}`),
}

const until = async (holds: () => Promise<boolean>) => {
  while (!(await holds())) await new Promise((r) => setTimeout(r, 10))
}

/** Whether a query of the app waits: for a lock of this kind, or of any but this. */
const waits = async (ctx: Harness, kind: 'advisory' | 'row') => {
  const { rows } = await ctx.db.execute(sql`
    select 1 from pg_locks l join pg_stat_activity a using (pid)
    where not l.granted and a.datname = current_database()
      and (l.locktype = 'advisory') = ${kind === 'advisory'}`)
  return rows.length > 0
}

async function withReminder() {
  const ctx = await setup()
  const task = await createTask(ctx, await createProject(ctx), 'Measure')
  const { id: person } = await createPerson(ctx, { name: 'Lena Fischer' })
  await ok(ctx, 'PUT', `/reminders/task/${task}`, { onDay: '2027-01-09', why: 'own' })
  const reminders = async () =>
    (await ctx.db.execute(sql`select on_day::text as day, why from reminders`)).rows
  return { ctx, task: String(task), person, reminders }
}

describe('while its delete is under way', () => {
  it.each(Object.entries(WRITES))('%s is not put on it, and it comes back', async (what, write) => {
    const { ctx, task, person, reminders } = await withReminder()
    // The last row that a delete takes of a thing. Held here, the delete stops before its end.
    await ctx.db.execute(sql`
      insert into unlinked_dismissed
        (workspace_id, target_type, target_id, source_type, source_id, excerpt, created_at)
      select workspace_id, 'task', ${task}, 'person', ${person}, 'Measure', created_at
      from tasks where id = ${task}`)
    let deleting: ReturnType<typeof send> | undefined
    let writing: ReturnType<typeof send> | undefined
    await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from unlinked_dismissed for update`)
      deleting = send(ctx, 'DELETE', `/tasks/${task}`)
      await until(() => waits(ctx, 'row'))
      writing = write(ctx, task)
      await Promise.race([writing, until(() => waits(ctx, 'advisory'))])
    })
    const deleted = (await deleting!).json()
    expect((await writing!).statusCode).toBe(what === 'a reminder done' ? 204 : 404)

    expect(await reminders()).toEqual([])
    const res = await send(ctx, 'POST', `/deletions/${deleted.undo.deletionId}/restore`)
    expect(res.statusCode).toBe(200)
    expect(await reminders()).toEqual([{ day: '2027-01-09', why: 'own' }])
  })
})

it('a reminder left on a thing that is gone gives way to the one that comes back', async () => {
  const { ctx, task, reminders } = await withReminder()
  const deletion = await remove(ctx, `/tasks/${task}`)
  await ctx.db.execute(sql`
    insert into reminders (workspace_id, object_type, object_id, on_day, why, created_at)
    select workspace_id, 'task', ${task}, '2027-01-05', 'late', deleted_at from deletions`)
  await ok(ctx, 'POST', `/deletions/${deletion}/restore`)
  expect(await reminders()).toEqual([{ day: '2027-01-09', why: 'own' }])
})
