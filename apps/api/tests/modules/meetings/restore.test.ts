import { DELETION_REFUSALS } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createMeeting, createPerson, createProject } from '../../helpers/builders'
import { listed, ok, remove, restore, send } from '../../helpers/deletions'
import { type Harness, setupWith } from '../../helpers/harness'
import { everything } from '../../helpers/snapshot'

/** A meeting brought back: held once, a whole series, one part of it, or its end. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const setup = () =>
  setupWith(cleanups, undefined, { clock: () => new Date('2026-12-01T09:00:00Z') })

const meeting = (id: string) => ({ type: 'meeting' as const, id })
const WEEKLY = 'FREQ=WEEKLY;BYDAY=TU'

/** A weekly series from Dec 8, with a person, a link, a note and two dates of its own. */
async function series(ctx: Harness) {
  const lena = await createPerson(ctx, { name: 'Lena Fischer' })
  const home = await createProject(ctx, 'Move to Hackney')
  const first = await createMeeting(ctx, {
    title: 'Review',
    startsLocal: '2026-12-08T09:00',
    rrule: WEEKLY,
    attendeeIds: [lena.id],
    projectId: home,
  })
  const id = first.meetingId
  await ok(ctx, 'DELETE', `/meetings/${id}/occurrences/2026-12-29T09:00`)
  await ok(ctx, 'PATCH', `/meetings/${id}/occurrences/2027-01-12T09:00`, {
    startsLocal: '2027-01-13T11:00',
  })
  await ok(ctx, 'POST', '/resources', { owner: meeting(id), url: 'https://example.com/agenda' })
  await ok(ctx, 'POST', '/relations', {
    from: meeting(id),
    to: { type: 'person', id: lena.id },
    note: 'hers',
  })
  await ok(ctx, 'POST', '/notes', { body: 'Bring keys.', anchor: meeting(id) })
  return { id, lena, home }
}

/** The same, changed from Jan 5 on: two parts. */
async function split(ctx: Harness) {
  const made = await series(ctx)
  const next = await ok<{ meetingId: string }>(ctx, 'POST', `/meetings/${made.id}/successors`, {
    from: '2027-01-05T09:00',
    startsLocal: '2027-01-05T10:00',
  })
  return { ...made, later: next.meetingId }
}

const rows = async (ctx: Harness, table: string) =>
  Number((await ctx.db.execute(sql.raw(`select count(*) as n from ${table}`))).rows[0]!.n)

const from = (ctx: Harness, id: string, date: string) =>
  remove(ctx, `/meetings/${id}/occurrences?from=${date}`)

describe('a meeting brought back', () => {
  it('held once, is as before', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const one = await createMeeting(ctx, { title: 'Viewing', attendeeIds: [lena.id] })
    const before = await everything(ctx)
    const id = await remove(ctx, `/meetings/${one.meetingId}`)
    expect((await listed(ctx)).deletions[0]).toMatchObject({ meeting: { span: 'once' } })
    expect(await restore(ctx, id)).toMatchObject({ meeting: { span: 'once' }, title: 'Viewing' })
    expect(await everything(ctx)).toEqual(before)
  })

  it('a whole series of two parts is one entry, and each part has its own again', async () => {
    const ctx = await setup()
    const { later } = await split(ctx)
    const before = await everything(ctx)
    const id = await remove(ctx, `/meetings/${later}?parts=all`)
    expect((await listed(ctx)).all).toBe(1)
    expect(await rows(ctx, 'meetings')).toBe(0)
    expect(await restore(ctx, id)).toMatchObject({ meeting: { span: 'whole' } })
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['the earlier', 'the later'])(
    'one part on its own, %s, takes back what the other kept',
    async (which) => {
      const ctx = await setup()
      const made = await split(ctx)
      const gone = which === 'the earlier' ? made.id : made.later
      const before = await everything(ctx)
      const id = await remove(ctx, `/meetings/${gone}`)
      await restore(ctx, id)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it.each([
    ['inside the only part', false, '2027-01-19T09:00'],
    ['inside the earlier part', true, '2026-12-22T09:00'],
    ['from the first date of the later part', true, '2027-01-05T10:00'],
  ])('ended %s, has its dates and its rule again', async (_, parts, date) => {
    const ctx = await setup()
    const made = parts ? await split(ctx) : { ...(await series(ctx)), later: '' }
    const target = date === '2027-01-05T10:00' ? made.later : made.id
    const before = await everything(ctx)
    const id = await from(ctx, target, date)
    expect((await listed(ctx)).deletions[0]).toMatchObject({
      type: 'meeting',
      meeting: { span: 'end', from: date },
    })
    expect(await restore(ctx, id)).toMatchObject({ seriesStays: false })
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['the earlier', 'the later'])(
    'one part on its own, %s, takes its reminder back',
    async (which) => {
      const ctx = await setup()
      const made = await split(ctx)
      const gone = which === 'the earlier' ? made.id : made.later
      await ok(ctx, 'PUT', `/reminders/meeting/${gone}`, { onDay: '2027-01-02', why: 'keys' })
      const before = await everything(ctx)
      const id = await remove(ctx, `/meetings/${gone}`)
      expect(await rows(ctx, 'reminders')).toBe(1)
      await restore(ctx, id)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it.each(['the earlier', 'the later'])(
    'one part on its own, %s, is connected to the other again',
    async (which) => {
      const ctx = await setup()
      const made = await split(ctx)
      const gone = which === 'the earlier' ? made.id : made.later
      await ok(ctx, 'POST', '/relations', {
        from: meeting(made.id),
        to: meeting(made.later),
        note: 'the same',
      })
      const before = await everything(ctx)
      await restore(ctx, await remove(ctx, `/meetings/${gone}`))
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('ended and then changed, is not restored when only its rule went', async () => {
    const ctx = await setup()
    const { id } = await series(ctx)
    const end = await from(ctx, id, '2027-01-19T09:00')
    await ok(ctx, 'PATCH', `/meetings/${id}`, { rrule: WEEKLY })
    const res = await send(ctx, 'POST', `/deletions/${end}/restore`)
    expect(res.json()).toMatchObject({ type: DELETION_REFUSALS.seriesChanged })
    expect((await listed(ctx)).all).toBe(1)
  })

  it('ended with a later part, then changed: the part is back and the rule stays', async () => {
    const ctx = await setup()
    const { id, later } = await split(ctx)
    const end = await from(ctx, id, '2026-12-22T09:00')
    await ok(ctx, 'PATCH', `/meetings/${id}`, { rrule: WEEKLY })
    expect(await restore(ctx, end)).toMatchObject({ seriesStays: true })
    const { rows: found } = await ctx.db.execute(sql`select id, rrule from meetings order by id`)
    expect(found.map((r) => r.id)).toContain(later)
    expect(found.find((r) => r.id === id)!.rrule).toBe(WEEKLY)
  })

  it('ended and then deleted: the series comes first, then its end', async () => {
    const ctx = await setup()
    const { id } = await series(ctx)
    const before = await everything(ctx)
    const end = await from(ctx, id, '2027-01-19T09:00')
    const all = await remove(ctx, `/meetings/${id}`)
    const early = await send(ctx, 'POST', `/deletions/${end}/restore`)
    expect(early.json()).toMatchObject({
      type: DELETION_REFUSALS.ownerDeleted,
      title: 'Restore Review first.',
    })
    await restore(ctx, all)
    await restore(ctx, end)
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['meeting first', 'project first'])(
    'is in its project again when that was deleted after it, the %s restored',
    async (order) => {
      const ctx = await setup()
      const { id, home } = await series(ctx)
      const before = await everything(ctx)
      const m = await remove(ctx, `/meetings/${id}`)
      const p = await remove(ctx, `/projects/${home}`)
      for (const one of order === 'meeting first' ? [m, p] : [p, m]) await restore(ctx, one)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('cancelled once has its own way back, and no entry', async () => {
    const ctx = await setup()
    const { id } = await series(ctx)
    const done = await ok(ctx, 'DELETE', `/meetings/${id}/occurrences/2026-12-15T09:00`)
    expect(done).toEqual({ undo: null })
  })
})
