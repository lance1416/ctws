import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createOrganisation, createPerson, createProject } from '../../helpers/builders'
import { listed, ok, remove, restore, send } from '../../helpers/deletions'
import { type Harness, setupWith } from '../../helpers/harness'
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
