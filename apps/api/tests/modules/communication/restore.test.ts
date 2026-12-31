import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createOrganisation, createPerson, createProject, createTask } from '../../helpers/builders'
import { listed, ok, remove, restore, send } from '../../helpers/deletions'
import { type Harness, secondUser, setupWith } from '../../helpers/harness'
import { everything } from '../../helpers/snapshot'

/** A message brought back: into its thread, with what was on it and whose turn it was. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const setup = () =>
  setupWith(cleanups, undefined, {
    clock: () => new Date('2026-12-28T09:00:00Z'),
    timezone: 'Europe/London',
  })

const person = (id: string) => ({ type: 'person' as const, id })
const to = (id: string) => ({ ...person(id), role: 'to' })
const organisation = (id: string) => ({ type: 'organisation' as const, id })
const message = (id: string) => ({ type: 'communication' as const, id })

type Sent = { id: string; threadId: string }
const log = (ctx: Harness, parties: object[], fields: object = {}) =>
  ok<Sent>(ctx, 'POST', '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: 'Keys',
    occurredAt: '2026-12-27T10:00:00Z',
    parties,
    ...fields,
  })

const turnOf = async (ctx: Harness, id: string) =>
  (await ctx.db.execute(sql`select awaiting_reply, turn from communications where id = ${id}`))
    .rows[0]

async function two(ctx: Harness) {
  const lena = await createPerson(ctx, { name: 'Lena Fischer' })
  const first = await log(ctx, [to(lena.id)], { occurredAt: '2026-12-26T10:00:00Z' })
  const second = await log(ctx, [to(lena.id)], {
    threadId: first.threadId,
    awaitingReply: true,
    followUpOn: '2027-01-04',
  })
  return { lena, first, second }
}

describe('a message brought back', () => {
  it('is as before, with its thread, when it was the only one', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const one = await log(ctx, [to(lena.id)], {
      awaitingReply: true,
      body: `For [@Lena](ctws://person/${lena.id}).`,
    })
    await ok(ctx, 'POST', '/resources', { owner: message(one.id), url: 'https://example.com/a' })
    const before = await everything(ctx)

    const id = await remove(ctx, `/communication/${one.id}`)
    expect((await listed(ctx)).deletions[0]).toMatchObject({
      type: 'communication',
      message: { channel: 'email', direction: 'sent', names: ['Lena Fischer'] },
    })
    expect(await restore(ctx, id)).toMatchObject({ title: 'Keys', elsewhere: null })
    expect(await everything(ctx)).toEqual(before)
  })

  it('takes back what its thread kept on another message of it', async () => {
    const ctx = await setup()
    const { lena, first } = await two(ctx)
    await ok(ctx, 'POST', '/relations', {
      from: message(first.id),
      to: person(lena.id),
      note: 'about her',
    })
    await ok(ctx, 'POST', '/resources', { owner: message(first.id), url: 'https://example.com/b' })
    const before = await everything(ctx)
    const id = await remove(ctx, `/communication/${first.id}`)
    await restore(ctx, id)
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['the first deleted first', 'the last deleted first'])(
    'is in one thread again when all of it was deleted, %s restored',
    async (order) => {
      const ctx = await setup()
      const { first, second } = await two(ctx)
      const before = await everything(ctx)
      const a = await remove(ctx, `/communication/${first.id}`)
      const b = await remove(ctx, `/communication/${second.id}`)
      const ids = order === 'the first deleted first' ? [a, b] : [b, a]
      for (const id of ids) expect(await restore(ctx, id)).toMatchObject({ elsewhere: null })
      expect(await everything(ctx)).toEqual(before)
    },
  )

  const remind = (ctx: Harness, id: string, onDay: string, why: string) =>
    ok(ctx, 'PUT', `/reminders/communication/${id}`, { onDay, why })
  const reminders = async (ctx: Harness) =>
    (await ctx.db.execute(sql`select object_id, on_day::text, why from reminders order by on_day`))
      .rows

  it.each([
    ['the other had none', null],
    ['the other had an earlier one', '2027-01-02'],
    ['the other had a later one', '2027-01-09'],
  ])('takes its reminder back from the one that stayed, when %s', async (_, other) => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    await remind(ctx, first.id, '2027-01-05', 'keys')
    if (other) await remind(ctx, second.id, other, 'deposit')
    const before = await everything(ctx)
    const id = await remove(ctx, `/communication/${first.id}`)
    expect(await reminders(ctx)).toMatchObject([{ object_id: second.id }])
    await restore(ctx, id)
    expect(await everything(ctx)).toEqual(before)
  })

  it.each(['changed', 'finished'])(
    'leaves the reminder where it is when it was %s since',
    async (what) => {
      const ctx = await setup()
      const { first, second } = await two(ctx)
      await remind(ctx, first.id, '2027-01-05', 'keys')
      const id = await remove(ctx, `/communication/${first.id}`)
      if (what === 'changed') await remind(ctx, second.id, '2027-01-07', 'keys')
      else await ok(ctx, 'DELETE', `/reminders/communication/${second.id}`)
      const now = await reminders(ctx)
      await restore(ctx, id)
      expect(await reminders(ctx)).toEqual(now)
    },
  )

  it.each(['the first deleted first', 'the last deleted first'])(
    'has each reminder where it was when all of the thread went, %s restored',
    async (order) => {
      const ctx = await setup()
      const { lena, first, second } = await two(ctx)
      const third = await log(ctx, [to(lena.id)], { threadId: first.threadId })
      await remind(ctx, first.id, '2027-01-05', 'keys')
      await remind(ctx, third.id, '2027-01-08', 'rent')
      const before = await everything(ctx)
      const ids = []
      for (const one of [first, third, second]) {
        ids.push(await remove(ctx, `/communication/${one.id}`))
      }
      if (order === 'the last deleted first') ids.reverse()
      for (const id of ids) await restore(ctx, id)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('has its reminder again after the one it moved to was deleted and restored', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    await remind(ctx, first.id, '2027-01-05', 'keys')
    const before = await everything(ctx)
    const a = await remove(ctx, `/communication/${first.id}`)
    const b = await remove(ctx, `/communication/${second.id}`)
    await restore(ctx, a)
    // It is its own, also while the one that it moved to is gone.
    expect(await reminders(ctx)).toEqual([
      expect.objectContaining({ object_id: first.id, on_day: '2027-01-05', why: 'keys' }),
    ])
    await restore(ctx, b)
    expect(await everything(ctx)).toEqual(before)
  })

  it('has its reminder again after a version that added a column', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    await remind(ctx, first.id, '2027-01-05', 'keys')
    await remind(ctx, second.id, '2027-01-08', 'rent')
    const before = await reminders(ctx)
    const id = await remove(ctx, `/communication/${first.id}`)
    await ctx.db.execute(sql`alter table reminders add column added text not null default 'new'`)
    await restore(ctx, id)
    expect(await reminders(ctx)).toEqual(before)
  })

  /** Some deleted one after the other, whose reminders all went to the one that stays. */
  async function allOnOne(ctx: Harness, days: readonly string[], onLast: string | null) {
    const { lena, first } = await two(ctx)
    const { threadId } = first
    const last = await log(ctx, [to(lena.id)], { threadId, occurredAt: '2026-12-28T08:00:00Z' })
    if (onLast) await remind(ctx, last.id, onLast, 'last')
    const gone = []
    for (const [i, day] of days.entries()) {
      const one = await log(ctx, [to(lena.id)], { threadId })
      await remind(ctx, one.id, day, `why ${i}`)
      gone.push(one.id)
    }
    const before = await everything(ctx)
    const ids = []
    for (const one of gone) ids.push(await remove(ctx, `/communication/${one}`))
    return { last, gone, before, ids }
  }

  const ORDERS = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ] as const
  it.each(
    ORDERS.flatMap((back) =>
      [
        ['2027-01-04', '2027-01-06', '2027-01-08'],
        ['2027-01-06', '2027-01-08', '2027-01-04'],
      ].flatMap((days) => [null, '2027-01-07'].map((onLast) => ({ days, back, onLast }))),
    ),
  )(
    'gives each its reminder again: days $days, restored $back, the last with $onLast',
    async ({ days, back, onLast }) => {
      const ctx = await setup()
      const { before, ids } = await allOnOne(ctx, days, onLast)
      for (const n of back) await restore(ctx, ids[n]!)
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('leaves the reminders of those still deleted on the one that has them', async () => {
    const ctx = await setup()
    const { last, gone, ids } = await allOnOne(ctx, ['2027-01-04', '2027-01-06'], null)
    await restore(ctx, ids[0]!)
    expect(await reminders(ctx)).toEqual([
      { object_id: gone[0], on_day: '2027-01-04', why: 'why 0' },
      { object_id: last.id, on_day: '2027-01-06', why: 'why 1' },
    ])
  })

  it('leaves one that was changed since where it is, and has the one that was behind it', async () => {
    const ctx = await setup()
    const { last, gone, ids } = await allOnOne(ctx, ['2027-01-04', '2027-01-06'], null)
    await remind(ctx, last.id, '2027-01-20', 'mine')
    for (const id of ids) await restore(ctx, id)
    const now = await reminders(ctx)
    expect(now).toHaveLength(2)
    // The first showed, and was changed. The second did not.
    expect(now).toEqual(
      expect.arrayContaining([
        { object_id: last.id, on_day: '2027-01-20', why: 'mine' },
        { object_id: gone[1], on_day: '2027-01-06', why: 'why 1' },
      ]),
    )
  })

  it('gives each its reminder again after the one that had them was deleted too', async () => {
    const ctx = await setup()
    const { last, before, ids } = await allOnOne(ctx, ['2027-01-04', '2027-01-06'], null)
    ids.push(await remove(ctx, `/communication/${last.id}`))
    for (const id of ids) await restore(ctx, id)
    expect(await everything(ctx)).toEqual(before)
  })

  it('has its connection to another message of the thread again', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    await ok(ctx, 'POST', '/relations', {
      from: message(first.id),
      to: message(second.id),
      note: 'answers it',
    })
    const before = await everything(ctx)
    await restore(ctx, await remove(ctx, `/communication/${first.id}`))
    expect(await everything(ctx)).toEqual(before)
    const a = await remove(ctx, `/communication/${first.id}`)
    const b = await remove(ctx, `/communication/${second.id}`)
    await restore(ctx, a)
    await restore(ctx, b)
    expect(await everything(ctx)).toEqual(before)
  })

  it('leaves the line that a text said of another thing as the text says it', async () => {
    const ctx = await setup()
    const { lena, first } = await two(ctx)
    const home = await createProject(ctx, 'Move to Hackney')
    await createTask(ctx, home, 'Call', undefined, {
      notes: `Tell [@Lena](ctws://person/${lena.id}) about [@Keys](ctws://communication/${first.id}).`,
    })
    const lines = async () =>
      (
        await ctx.db.execute(
          sql`select excerpt from relations where to_type = 'person' and origin = 'mention'`,
        )
      ).rows
    const said = await lines()
    const id = await remove(ctx, `/communication/${first.id}`)
    expect(await lines()).toEqual(said)
    await restore(ctx, id)
    expect(await lines()).toEqual(said)
  })

  it('says so when its thread is gone for good', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    const a = await remove(ctx, `/communication/${first.id}`)
    const b = await remove(ctx, `/communication/${second.id}`)
    await ok(ctx, 'DELETE', `/deletions/${b}`)
    expect(await restore(ctx, a)).toMatchObject({
      elsewhere: { why: 'gone', lost: 'communication' },
    })
  })

  it('says so when the rest of its thread has been moved to another', async () => {
    const ctx = await setup()
    const { lena, first, second } = await two(ctx)
    const other = await log(ctx, [to(lena.id)], { subject: 'Lease' })
    const id = await remove(ctx, `/communication/${first.id}`)
    await ok(ctx, 'PATCH', `/communication/${second.id}`, { threadId: other.threadId })
    expect(await restore(ctx, id)).toMatchObject({
      elsewhere: { why: 'gone', lost: 'communication' },
    })
  })

  it.each(['message first', 'person first'])(
    'waits again when the person on it was deleted after it, the %s restored',
    async (order) => {
      const ctx = await setup()
      const { lena, second } = await two(ctx)
      const before = await everything(ctx)
      const m = await remove(ctx, `/communication/${second.id}`)
      const p = await remove(ctx, `/people/${lena.id}`)
      if (order === 'message first') {
        await restore(ctx, m)
        // Nobody is on it: nobody is waited for.
        expect(await turnOf(ctx, second.id)).toMatchObject({ awaiting_reply: false })
        await restore(ctx, p)
      } else {
        await restore(ctx, p)
        await restore(ctx, m)
      }
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it.each(['message first', 'project first'])(
    'is in its project again when that was deleted after it, the %s restored',
    async (order) => {
      const ctx = await setup()
      const lena = await createPerson(ctx, { name: 'Lena Fischer' })
      const home = await createProject(ctx, 'Move to Hackney')
      const one = await log(ctx, [to(lena.id)], { projectId: home })
      const before = await everything(ctx)
      const m = await remove(ctx, `/communication/${one.id}`)
      const p = await remove(ctx, `/projects/${home}`)
      if (order === 'message first') {
        expect(await restore(ctx, m)).toMatchObject({
          elsewhere: { why: 'gone', lost: 'project' },
        })
        await restore(ctx, p)
      } else {
        await restore(ctx, p)
        await restore(ctx, m)
      }
      expect(await everything(ctx)).toEqual(before)
    },
  )

  it('is with one of two organisations merged since', async () => {
    const ctx = await setup()
    const [a, b] = [
      await createOrganisation(ctx, { name: 'Marsh Lane' }),
      await createOrganisation(ctx, { name: 'Marsh Lane Ltd' }),
    ]
    const one = await log(ctx, [
      { ...organisation(a.id), role: 'to' },
      { ...organisation(b.id), role: 'to' },
    ])
    const id = await remove(ctx, `/communication/${one.id}`)
    await ok(ctx, 'POST', `/organisations/${a.id}/merge`, { into: b.id })
    const res = await send(ctx, 'POST', `/deletions/${id}/restore`)
    expect(res.statusCode, res.body).toBe(200)
    const { rows } = await ctx.db.execute(sql`select party_id, role from communication_parties`)
    expect(rows).toEqual([{ party_id: b.id, role: 'to' }])
  })
})

describe('the old address of a thread', () => {
  const at = async (ctx: Harness, id: string) => {
    const res = await send(ctx, 'GET', `/tombstones/communication/${id}`)
    return res.statusCode === 200 ? res.json() : res.statusCode
  }

  it('has what the address of its last message has, until that is back', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    // The older one goes last.
    await remove(ctx, `/communication/${second.id}`)
    expect(await at(ctx, first.threadId)).toBe(404)
    const last = await remove(ctx, `/communication/${first.id}`)
    const there = await at(ctx, first.threadId)
    expect(there).toMatchObject({ id: first.id, title: 'Keys', restore: { deletionId: last } })
    expect(there).toEqual(await at(ctx, first.id))
    await restore(ctx, last)
    expect(await at(ctx, first.threadId)).toBe(404)
  })

  it('has nothing once its last message was deleted for ever', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    await remove(ctx, `/communication/${first.id}`)
    const last = await remove(ctx, `/communication/${second.id}`)
    await ok(ctx, 'DELETE', `/deletions/${last}`)
    expect(await at(ctx, first.threadId)).toBe(404)
  })

  it('has nothing when its last message went to another thread', async () => {
    const ctx = await setup()
    const { lena, first, second } = await two(ctx)
    const other = await log(ctx, [to(lena.id)], { subject: 'Lease' })
    await remove(ctx, `/communication/${first.id}`)
    await ok(ctx, 'PATCH', `/communication/${second.id}`, { threadId: other.threadId })
    expect(await at(ctx, first.threadId)).toBe(404)
  })

  it('is the workspace’s own', async () => {
    const ctx = await setup()
    const { first, second } = await two(ctx)
    for (const one of [first, second]) await remove(ctx, `/communication/${one.id}`)
    expect(await at(ctx, first.threadId)).toMatchObject({ id: second.id })
    expect(await at(await secondUser(ctx), first.threadId)).toBe(404)
  })
})
