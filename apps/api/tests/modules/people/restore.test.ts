import type { DeletionId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createTask,
} from '../../helpers/builders'
import { listed, ok, remove, restore } from '../../helpers/deletions'
import { type Harness, setupWith } from '../../helpers/harness'
import { everything } from '../../helpers/snapshot'

/** A person brought back: their details, photo, places, jobs and turns as they were. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const NOW = new Date('2026-12-28T09:00:00Z')

async function setup() {
  return setupWith(cleanups, undefined, { clock: () => NOW, timezone: 'Europe/London' })
}

const person = (id: string) => ({ type: 'person' as const, id })
const to = (id: string) => ({ ...person(id), role: 'to' })
const organisation = (id: string) => ({ type: 'organisation' as const, id })

const send = (ctx: Harness, parties: object[], fields: object = {}) =>
  ok<{ id: string }>(ctx, 'POST', '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Keys',
    occurredAt: '2026-12-27T10:00:00Z',
    awaitingReply: true,
    followUpOn: '2027-01-04',
    parties,
    ...fields,
  })

const turnOf = async (ctx: Harness, id: string) =>
  (
    await ctx.db.execute(sql`
      select awaiting_reply, follow_up_on::text, turn, turn_on::text
      from communications where id = ${id}`)
  ).rows[0]

const attendees = async (ctx: Harness, table = 'meeting_attendees') =>
  (await ctx.db.execute(sql.raw(`select meeting_id, person_id from ${table} order by 1, 2`))).rows

/** Someone with something of each kind that their delete takes. */
async function full(ctx: Harness) {
  const project = await createProject(ctx, 'Move to Hackney')
  const firm = await createOrganisation(ctx, { name: 'Marsh Lane Lettings' })
  const { circles } = await ok<{ circles: { id: string }[] }>(ctx, 'PUT', '/people/circles', {
    circles: [{ name: 'Flat' }],
  })
  const lena = await createPerson(ctx, {
    name: 'Lena Fischer',
    note: 'Has the keys.',
    projectIds: [project],
    circleIds: [circles[0]!.id as never],
  })
  await ok(ctx, 'PATCH', `/people/${lena.id}`, {
    aliases: [{ name: 'Lenchen', label: 'Nickname' }],
    channels: [{ kind: 'email', value: 'lena@example.com' }],
  })
  await ok(ctx, 'PUT', `/people/${lena.id}/roles`, {
    roles: [{ organisationId: firm.id, title: 'Agent', from: '2024-03' }],
  })
  const held = await createMeeting(ctx, {
    title: 'Viewing',
    startsLocal: '2026-12-01T09:00',
    attendeeIds: [lena.id],
  })
  const coming = await createMeeting(ctx, {
    title: 'Signing',
    startsLocal: '2027-01-12T09:00',
    attendeeIds: [lena.id],
  })
  const alone = await send(ctx, [to(lena.id)])
  const other = await createPerson(ctx, { name: 'Tom Okafor' })
  const both = await send(ctx, [to(lena.id), to(other.id)], { subject: 'Deposit' })
  const task = await createTask(ctx, project, 'Call the agent', undefined, {
    notes: `Ask [@Lena](ctws://person/${lena.id}).`,
  })
  await ok(ctx, 'POST', '/relations', {
    from: person(lena.id),
    to: { type: 'task', id: task },
    note: 'she knows',
  })
  await ok(ctx, 'POST', '/notes', { body: 'About her.', anchor: person(lena.id) })
  await ok(ctx, 'POST', '/resources', { owner: person(lena.id), url: 'https://example.com/lena' })
  await ok(ctx, 'PUT', `/reminders/person/${lena.id}`, { onDay: '2027-01-02', why: 'keys' })
  // A photo as the store would hold it.
  await ctx.db.execute(sql`
    insert into files (id, workspace_id, key, created_at)
    select '019f0000-0000-7000-8000-0000000000f1', workspace_id, 'k/1', ${NOW.toISOString()}
    from people where id = ${lena.id}`)
  await ctx.db.execute(sql`
    update people set avatar_id = '019f0000-0000-7000-8000-0000000000f1' where id = ${lena.id}`)
  return { project, firm, lena, other, held, coming, alone, both, task }
}

describe('a person brought back', () => {
  it('is as before, with their photo, jobs, meetings, projects and turns', async () => {
    const ctx = await setup()
    const { lena, alone } = await full(ctx)
    const before = await everything(ctx)

    const id = await remove(ctx, `/people/${lena.id}`)
    expect(await turnOf(ctx, alone.id)).toMatchObject({ awaiting_reply: false, turn: 'nobody' })
    const due = await ctx.db.execute(sql`select due_at from file_deletes`)
    expect(new Date(String(due.rows[0]!.due_at)) > new Date('2027-01-27T00:00:00Z')).toBe(true)
    expect((await listed(ctx)).deletions[0]).toMatchObject({
      type: 'person',
      title: 'Lena Fischer',
    })

    expect(await restore(ctx, id)).toMatchObject({
      type: 'person',
      title: 'Lena Fischer',
      missingConnections: 0,
      elsewhere: null,
    })
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['person first', 'organisation first'])(
    'has their job again when the organisation was deleted after, the %s restored',
    async (order) => {
      const ctx = await setup()
      const { lena, firm } = await full(ctx)
      const before = await everything(ctx)
      const p = await remove(ctx, `/people/${lena.id}`)
      const o = await remove(ctx, `/organisations/${firm.id}`)
      for (const id of order === 'person first' ? [p, o] : [o, p]) await restore(ctx, id)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it.each(['person first', 'task first'])(
    'is joined again to a task deleted after them, the %s restored',
    async (order) => {
      const ctx = await setup()
      const { lena, task } = await full(ctx)
      const before = await everything(ctx)
      const p = await remove(ctx, `/people/${lena.id}`)
      const t = await remove(ctx, `/tasks/${task}`)
      for (const id of order === 'person first' ? [p, t] : [t, p]) await restore(ctx, id)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('is in their project again after it and they were deleted and restored in turn', async () => {
    const ctx = await setup()
    const { lena, project } = await full(ctx)
    const before = await everything(ctx)
    const gone = await remove(ctx, `/projects/${project}`)
    const p = await remove(ctx, `/people/${lena.id}`)
    await restore(ctx, gone)
    await restore(ctx, p)
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['the first deleted first', 'the second deleted first'])(
    'gives a shared message its turn back when both of its people were deleted, %s',
    async (order) => {
      const ctx = await setup()
      const { lena, other, both } = await full(ctx)
      const before = await everything(ctx)
      const was = await turnOf(ctx, both.id)
      const a = await remove(ctx, `/people/${lena.id}`)
      const b = await remove(ctx, `/people/${other.id}`)
      expect(await turnOf(ctx, both.id)).toMatchObject({ turn: 'nobody' })
      const [first, second] = order === 'the first deleted first' ? [a, b] : [b, a]
      await restore(ctx, first as DeletionId)
      // One of those on it is back: it waits again.
      expect(await turnOf(ctx, both.id)).toEqual(was)
      await restore(ctx, second as DeletionId)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it.each(['person first', 'meeting first'])(
    'is at a meeting deleted after them, and is named there once, the %s restored',
    async (order) => {
      const ctx = await setup()
      const { lena, held } = await full(ctx)
      const before = await everything(ctx)
      const p = await remove(ctx, `/people/${lena.id}`)
      const m = await remove(ctx, `/meetings/${held.meetingId}`)
      for (const id of order === 'person first' ? [p, m] : [m, p]) await restore(ctx, id)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it.each(['person first', 'meeting first'])(
    'is at a meeting deleted before them, the %s restored',
    async (order) => {
      const ctx = await setup()
      const { lena, held, coming } = await full(ctx)
      const before = await everything(ctx)
      const m = await remove(ctx, `/meetings/${held.meetingId}`)
      const n = await remove(ctx, `/meetings/${coming.meetingId}`)
      const p = await remove(ctx, `/people/${lena.id}`)
      const ids = order === 'person first' ? [p, m, n] : [m, n, p]
      for (const [i, id] of ids.entries()) {
        await restore(ctx, id)
        // Never both an attendee and a deleted one.
        const named = await attendees(ctx, 'meeting_deleted_attendees')
        for (const row of await attendees(ctx)) expect(named, `step ${i}`).not.toContainEqual(row)
      }
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('is named on a meeting that was held, when the meeting comes back while they are gone', async () => {
    const ctx = await setup()
    const { lena, held } = await full(ctx)
    const m = await remove(ctx, `/meetings/${held.meetingId}`)
    await remove(ctx, `/people/${lena.id}`)
    expect(await restore(ctx, m)).toMatchObject({ missingConnections: 1 })
    expect(await attendees(ctx, 'meeting_deleted_attendees')).toContainEqual({
      meeting_id: held.meetingId,
      person_id: lena.id,
    })
  })
})

describe('an organisation brought back', () => {
  it('is as before, with the jobs at it and its turns', async () => {
    const ctx = await setup()
    const { firm } = await full(ctx)
    await send(ctx, [{ ...organisation(firm.id), role: 'to' }], { subject: 'Lease' })
    const before = await everything(ctx)
    const id = await remove(ctx, `/organisations/${firm.id}`)
    expect(await restore(ctx, id)).toMatchObject({ type: 'organisation', missingConnections: 0 })
    expect(await everything(ctx)).toEqual(before)
  })
})
