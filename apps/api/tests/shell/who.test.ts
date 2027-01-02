import type { TaskId, UserId, WorkspaceId } from '@ctws/contracts'
import { dayIn } from '@ctws/core'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  cancelMeeting,
  continueSeries,
  createMeeting,
  updateOccurrence,
  updateSeries,
} from '../../src/modules/meetings/service'
import { createNote, deleteNote, updateNote } from '../../src/modules/notes/service'
import { notes } from '../../src/modules/notes/tables'
import { standingEvents } from '../../src/modules/tasks/queries/standing'
import { createTask, deleteTask, keepTask, updateTask } from '../../src/modules/tasks/service'
import type { Actor } from '../../src/platform/db/scope'
import { restoreDeletion } from '../../src/shell/deletions/restore'
import { linkRegistry } from '../../src/shell/links'
import { inboxId, projectLinkable } from '../../src/shell/projects'
import * as build from '../helpers/builders'
import { ok, remove } from '../helpers/deletions'
import { type Harness, secondUser, setupWith } from '../helpers/harness'
import { addMember, makeTeam } from '../helpers/teams'

/**
 * Two people in one team, a day apart. The endpoints of a module are not open to a team, so the
 * services are called as its routes would call them.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const START = '2026-10-22T20:00:00Z'
let now: Date
const later = (seconds: number) => (now = new Date(now.getTime() + seconds * 1000))

type Person = { id: UserId; zone: string }
let ctx: Harness
let team: WorkspaceId
let A: Person
let B: Person
const by = (who: Person): Actor => ({
  workspaceId: team,
  isTeam: true,
  zone: who.zone,
  by: who.id,
  now,
})
const calendarOf = (who: Person) => ({ today: dayIn(now, who.zone), zone: who.zone })

beforeEach(async () => {
  now = new Date(START)
  const zones = ['Pacific/Auckland', 'America/Vancouver'] as const
  ctx = await setupWith(cleanups, 'a@example.com', { clock: () => now, timezone: zones[0] })
  const other = await secondUser(ctx, 'b@example.com', zones[1])
  const idOf = async (who: Harness) => (await ok<{ id: UserId }>(who, 'GET', '/auth/me')).id
  A = { id: await idOf(ctx), zone: zones[0] }
  B = { id: await idOf(other), zone: zones[1] }
  team = await makeTeam(ctx, ctx)
  await addMember(ctx, team, other)
})

const registryOf = () =>
  linkRegistry([...ctx.modules.map((m) => m.linkable), projectLinkable], () => now)

const FROM = { at: new Date('2026-10-22T09:00:00Z'), address: null, browser: null }
type Body = Parameters<typeof createTask>[2]
const taskBy = async (who: Person, fields: Partial<Body> = {}) => {
  const projectId = await inboxId(ctx.db, team)
  const body: Body = { projectId, title: 'Paint', status: 'todo', ...fields }
  return (await createTask(ctx.db, by(who), body, calendarOf(who))).task.id
}
const patch = async (who: Person, id: TaskId, body: Parameters<typeof updateTask>[3]) =>
  (await updateTask(ctx.db, by(who), id, body, calendarOf(who))).task

/** Who changed it is known while `updated_at` is of that change, or of its making. */
async function whoOf(table: 'tasks' | 'notes' | 'meetings', id: string) {
  const { rows } = await ctx.db.execute(sql`
    select made_by_id as made,
      case when updated_at = coalesce(changed_by_at, created_at) then changed_by_id end as changed
    from ${sql.identifier(table)} where id = ${id}`)
  return rows[0]
}
async function eventsBy(id: string) {
  const { rows } = await ctx.db.execute(sql`
    select type, by_id as by from events where object_id = ${id} order by occurred_at, id`)
  return rows.map((r) => [r.type, r.by])
}

const byA = () => ({ made: A.id, changed: A.id })
const madeAchangedB = () => ({ made: A.id, changed: B.id })

describe('who made a change', () => {
  it('is said of a task, in its row and its log', async () => {
    const id = await taskBy(A)
    expect(await whoOf('tasks', id)).toEqual(byA())
    await patch(B, id, { title: 'Paint the door' })
    expect(await whoOf('tasks', id)).toEqual(madeAchangedB())
    expect(await eventsBy(id)).toEqual([
      ['created', A.id],
      ['title_changed', B.id],
    ])
  })

  it('is said of a task that was moved', async () => {
    const [id, parentId] = [await taskBy(A), await taskBy(A)]
    await patch(B, id, { projectId: await inboxId(ctx.db, team), parentId })
    expect(await whoOf('tasks', id)).toEqual(madeAchangedB())
  })

  it('is not said of a parent, whose status is worked out, nor then who changed it before', async () => {
    const parentId = await taskBy(A)
    const id = await taskBy(A, { parentId })
    expect(await whoOf('tasks', parentId)).toEqual(byA())
    later(20)
    await patch(B, id, { status: 'done' })
    const { rows } = await ctx.db.execute(sql`select status from tasks where id = ${parentId}`)
    expect(rows[0]).toEqual({ status: 'done' })
    expect(await whoOf('tasks', parentId)).toEqual({ made: A.id, changed: null })
  })

  it('is said of the next one of a repeating task: who finished the last made it', async () => {
    const repeat = { kind: 'rule', rule: 'FREQ=WEEKLY' } as const
    const id = await taskBy(A, { scheduledOn: '2026-10-22', repeat })
    const { nextId } = await patch(B, id, { status: 'done' })
    expect(await whoOf('tasks', nextId!)).toEqual({ made: B.id, changed: B.id })
  })

  it('is said of a note when its words change, not when it is pinned', async () => {
    const registry = registryOf()
    const { note } = await createNote(registry, ctx.db, by(A), { body: 'Bring keys' })
    expect(await whoOf('notes', note.id)).toEqual(byA())
    await updateNote(registry, ctx.db, by(B), note.id, { pinned: true })
    expect(await whoOf('notes', note.id)).toEqual(byA())
    await updateNote(registry, ctx.db, by(B), note.id, { body: 'Bring both keys' })
    expect(await whoOf('notes', note.id)).toEqual(madeAchangedB())
    expect(await eventsBy(note.id)).toEqual([
      ['created', A.id],
      ['edited', B.id],
    ])
  })

  const series = () =>
    createMeeting(ctx.db, by(A), {
      title: 'Viewing',
      startsLocal: '2026-10-26T09:00',
      timeZone: 'America/Vancouver',
      durationMinutes: 30,
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
    })
  const SECOND = '2026-11-02T09:00'

  it('is said of a meeting', async () => {
    const { meetingId: id } = await series()
    expect(await whoOf('meetings', id)).toEqual(byA())
    await updateSeries(ctx.db, by(B), id, { title: 'Second viewing' })
    expect(await whoOf('meetings', id)).toEqual(madeAchangedB())
    expect(await eventsBy(id)).toEqual([
      ['created', A.id],
      ['field_changed', B.id],
    ])
  })

  it.each([
    ['moved', (id) => updateOccurrence(ctx.db, by(B), id, SECOND, { durationMinutes: 45 })],
    ['cancelled', (id) => cancelMeeting(ctx.db, by(B), id, 'one', SECOND)],
    ['the last', (id) => cancelMeeting(ctx.db, by(B), id, 'following', SECOND)],
  ] satisfies [string, (id: Awaited<ReturnType<typeof series>>['meetingId']) => unknown][])(
    'is said of a series when one of its dates is %s',
    async (_, change) => {
      const { meetingId: id } = await series()
      await change(id)
      expect(await whoOf('meetings', id)).toEqual(madeAchangedB())
    },
  )

  it('is said of both parts of a series that is split', async () => {
    const { meetingId: id } = await series()
    const next = await continueSeries(ctx.db, by(B), id, { from: SECOND, title: 'Handover' })
    expect(await whoOf('meetings', id)).toEqual(madeAchangedB())
    expect(await whoOf('meetings', next.meetingId)).toEqual({ made: B.id, changed: B.id })
  })

  it('is the person of the request', async () => {
    const id = await build.createTask(ctx, await build.createProject(ctx), 'Mine')
    expect(await whoOf('tasks', id)).toEqual(byA())
    expect(await eventsBy(id)).toEqual([['created', A.id]])
    const deletion = await remove(ctx, `/tasks/${id}`)
    const { rows } = await ctx.db.execute(
      sql`select by_id as by from deletions where id = ${deletion}`,
    )
    expect(rows).toEqual([{ by: A.id }])
  })

  it('is said of a text in which a mention was linked from the other page', async () => {
    const lena = await build.createPerson(ctx, { name: 'Lena Fischer' })
    const id = await build.createTask(ctx, await build.createProject(ctx), 'Call', undefined, {
      notes: 'Ask Lena Fischer.',
    })
    await ctx.db.execute(sql`update tasks set changed_by_id = ${B.id} where id = ${id}`)
    later(20)
    const at = `/unlinked/person/${lena.id}`
    const { items } = await ok(ctx, 'GET', at)
    await ok(ctx, 'POST', `${at}/link`, { ...items[0], source: { type: 'task', id } })
    expect(await whoOf('tasks', id)).toEqual(byA())
  })
})

describe('a change taken back', () => {
  const standing = async (id: TaskId) => {
    const { rows } = await ctx.db.execute(sql`
      select ev.by_id as by from ${standingEvents(team, sql`ev.object_id = ${id}`)} ev
      where ev.type = 'status_changed' order by ev.occurred_at`)
    return rows.map((r) => r.by)
  }

  it('by someone else is a change of his own: the history keeps both', async () => {
    const id = await taskBy(A)
    await patch(A, id, { status: 'done' })
    later(20)
    await patch(B, id, { status: 'todo' })
    expect(await eventsBy(id)).toEqual([
      ['created', A.id],
      ['status_changed', A.id],
      ['status_changed', B.id],
    ])
    expect(await standing(id)).toEqual([A.id, B.id])
  })

  it('by the same person leaves nothing', async () => {
    const id = await taskBy(A)
    await patch(A, id, { status: 'done' })
    later(20)
    await patch(A, id, { status: 'todo' })
    expect(await eventsBy(id)).toEqual([['created', A.id]])
  })

  it('by anyone leaves nothing of one that has nobody, from before teams', async () => {
    const id = await taskBy(A)
    await patch(A, id, { status: 'done' })
    await ctx.db.execute(sql`update events set by_id = null where object_id = ${id}`)
    later(20)
    await patch(B, id, { status: 'todo' })
    expect(await eventsBy(id)).toEqual([['created', null]])
  })

  it('is only the newest: what someone else did in between stands', async () => {
    const id = await taskBy(A)
    await patch(B, id, { status: 'done' })
    for (const status of ['in_progress', 'todo', 'done'] as const) await patch(A, id, { status })
    later(20)
    await patch(B, id, { status: 'todo' })
    const people = (await eventsBy(id)).map(([, who]) => who)
    expect(people).toEqual([A.id, B.id, A.id, A.id, A.id, B.id])
  })

  it('gives a task the time it was finished, also when someone else had finished it', async () => {
    const id = await taskBy(A)
    await patch(A, id, { status: 'done' })
    later(20)
    await patch(B, id, { status: 'todo' })
    later(20)
    const task = await patch(B, id, { status: 'done' })
    expect(task.completedAt?.toISOString()).toBe('2026-10-22T20:00:00.000Z')
    expect(await standing(id)).toEqual([A.id])
  })

  it('is not one sitting of two people writing', async () => {
    const id = await taskBy(A)
    await patch(A, id, { notes: 'White' })
    later(60)
    await patch(A, id, { notes: 'White gloss' })
    later(60)
    await patch(B, id, { notes: 'White gloss, two coats' })
    expect(await eventsBy(id)).toEqual([
      ['created', A.id],
      ['notes_changed', A.id],
      ['notes_changed', B.id],
    ])
  })

  it('is one sitting when nobody is named for what was written before', async () => {
    const id = await taskBy(A)
    await patch(A, id, { notes: 'White' })
    await ctx.db.execute(sql`update events set by_id = null where object_id = ${id}`)
    later(60)
    await patch(B, id, { notes: 'White gloss' })
    const { rows } = await ctx.db.execute(sql`
      select by_id as by, payload from events where object_id = ${id} and type = 'notes_changed'`)
    expect(rows).toMatchObject([{ by: null, payload: { from: null, to: 'White gloss' } }])
  })
})

describe('the zone', () => {
  it('of a note that is named by its day is that of who reads it', async () => {
    const registry = registryOf()
    const { note } = await createNote(registry, ctx.db, by(A), { body: 'Bring keys' })
    // Its meeting was deleted, and it keeps the day it was of.
    await ctx.db.update(notes).set({ heldAt: now }).where(eq(notes.id, note.id))
    const titleFor = async (who: Person) => {
      const reader = { workspaceId: team, isTeam: true, zone: who.zone }
      const want = { ids: [note.id], limit: 1 }
      return (await registry.of('note').rows(ctx.db, reader, want))[0]!.title
    }
    expect(await titleFor(A)).toBe('Bring keys, Oct 23')
    expect(await titleFor(B)).toBe('Bring keys, Oct 22')
  })

  it('of the 30 days is that of the person who deleted', async () => {
    const lastDayOf = async (who: Person) => {
      const undo = await deleteTask(ctx.db, by(who), await taskBy(A), {
        series: 'stop',
        cal: calendarOf(who),
      })
      const until = new Date(undo!.until)
      const { rows } = await ctx.db.execute(
        sql`select by_id as by from deletions where id = ${undo!.deletionId}`,
      )
      return {
        by: rows[0]!.by,
        last: dayIn(until, who.zone),
        after: dayIn(new Date(until.getTime() + 1), who.zone),
      }
    }
    expect(await lastDayOf(A)).toEqual({ by: A.id, last: '2026-11-22', after: '2026-11-23' })
    expect(await lastDayOf(B)).toEqual({ by: B.id, last: '2026-11-21', after: '2026-11-22' })
  })
})

describe('what comes back when an account is gone', () => {
  const kinds = () =>
    new Map(ctx.modules.flatMap((m) => m.restorables?.(registryOf()) ?? []).map((r) => [r.type, r]))
  const forgetB = () => ctx.db.execute(sql`delete from users where id = ${B.id}`)
  const nobody = { made: null, changed: null }

  it('has nobody where that person was, and the others as they were', async () => {
    const registry = registryOf()
    const task = await taskBy(B)
    await patch(A, task, { title: 'Paint the door' })
    const { note } = await createNote(registry, ctx.db, by(B), { body: 'Bring keys' })
    const { meetingId } = await createMeeting(ctx.db, by(B), {
      title: 'Viewing',
      startsLocal: '2026-10-26T09:00',
      timeZone: 'UTC',
      durationMinutes: 30,
    })
    const undos = [
      await deleteTask(ctx.db, by(B), task, { series: 'stop', cal: calendarOf(B) }),
      await deleteNote(registry, ctx.db, by(B), note.id),
      await cancelMeeting(ctx.db, by(B), meetingId, 'all'),
    ]
    await forgetB()
    for (const undo of undos) await restoreDeletion(ctx.db, by(A), kinds(), undo!.deletionId, FROM)

    expect(await whoOf('tasks', task)).toEqual({ made: null, changed: A.id })
    expect(await eventsBy(task)).toEqual([
      ['created', null],
      ['title_changed', A.id],
    ])
    expect(await whoOf('notes', note.id)).toEqual(nobody)
    expect(await eventsBy(note.id)).toEqual([['created', null]])
    expect(await whoOf('meetings', meetingId)).toEqual(nobody)
    expect(await eventsBy(meetingId)).toEqual([['created', null]])
  })

  const skipped = async () => {
    const repeat = { kind: 'rule', rule: 'FREQ=WEEKLY' } as const
    const id = await taskBy(A, { scheduledOn: '2026-10-22', repeat })
    const undo = await deleteTask(ctx.db, by(B), id, { series: 'keep', cal: calendarOf(B) })
    const { rows } = await ctx.db.execute(sql`select id from tasks where workspace_id = ${team}`)
    return { id, next: rows[0]!.id as TaskId, deletion: undo!.deletionId }
  }

  it('a repeating task has its series again: the next one is untouched, its maker gone', async () => {
    const { id, next, deletion } = await skipped()
    await forgetB()
    const back = await restoreDeletion(ctx.db, by(A), kinds(), deletion, FROM)
    expect(back.repeatsNoMore).toBe(false)
    expect(await whoOf('tasks', id)).toEqual(byA())
    expect(await whoOf('tasks', next)).toBeUndefined()
  })

  it('a repeating task has it no more when the next one was changed, its maker gone too', async () => {
    const { next, deletion } = await skipped()
    // Not in the log, so that only its row says it.
    await keepTask(ctx.db, by(A), next)
    await forgetB()
    const back = await restoreDeletion(ctx.db, by(A), kinds(), deletion, FROM)
    expect(back.repeatsNoMore).toBe(true)
    expect(await whoOf('tasks', next)).toEqual(nobody)
  })
})
