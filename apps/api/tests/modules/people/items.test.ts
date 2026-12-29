import type { PersonResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import { made } from '../../helpers/connections'
import { type Harness, setupWith } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
const ask = (ctx: Harness, method: Method, url: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/v1/people/${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })
async function ok<T = PersonResponse>(
  ctx: Harness,
  method: Method,
  url: string,
  payload?: object,
): Promise<T> {
  const res = await ask(ctx, method, url, payload)
  expect(res.statusCode, res.body).toBe(method === 'POST' ? 201 : 200)
  return res.json() as T
}
type Removed = { person: PersonResponse; removed: { id: string; at: number } }

async function setup() {
  const ctx = await setupWith(cleanups)
  const [acme, birch] = [
    await made(ctx, '/api/v1/organisations', { name: 'Acme' }),
    await made(ctx, '/api/v1/organisations', { name: 'Birch' }),
  ]
  return { ctx, acme, birch, ann: (await createPerson(ctx, { name: 'Ann' })).id }
}

describe('one item of a person', () => {
  it('a role is added, changed, removed and put back where it was', async () => {
    const { ctx, acme, birch, ann } = await setup()
    await ok(ctx, 'POST', `${ann}/roles`, { organisationId: acme, title: 'Engineer' })
    const two = await ok(ctx, 'POST', `${ann}/roles`, { organisationId: birch, from: '2024-01' })
    const [first, second] = two.roles
    expect(two.roles.map((r) => r.organisationName)).toEqual(['Acme', 'Birch'])

    const led = await ok(ctx, 'PATCH', `${ann}/roles/${first!.id}`, { title: 'Lead' })
    expect(led.roles).toEqual([{ ...first, title: 'Lead' }, second])

    const { person, removed } = await ok<Removed>(ctx, 'DELETE', `${ann}/roles/${first!.id}`)
    expect(person.roles).toEqual([second])
    expect(removed).toMatchObject({ id: first!.id, at: 0, title: 'Lead' })
    const back = await ok(ctx, 'POST', `${ann}/roles`, removed)
    expect(back.roles).toEqual(led.roles)
    // Sent again, it is there already.
    expect((await ok(ctx, 'POST', `${ann}/roles`, removed)).roles).toEqual(led.roles)
  })

  it('channels and other names are written the same way', async () => {
    const { ctx, ann } = await setup()
    const phone = { kind: 'phone', value: '+44 20 7946 0000' }
    await ok(ctx, 'POST', `${ann}/channels`, phone)
    const { channels } = await ok(ctx, 'POST', `${ann}/channels`, {
      kind: 'email',
      value: 'ann@example.com',
      at: 0,
    })
    expect(channels.map((c) => c.kind)).toEqual(['email', 'phone'])
    const labelled = await ok(ctx, 'PATCH', `${ann}/channels/${channels[1]!.id}`, { label: 'work' })
    expect(labelled.channels).toEqual([channels[0], { ...channels[1], label: 'work' }])
    const gone = await ok<Removed>(ctx, 'DELETE', `${ann}/channels/${channels[0]!.id}`)
    expect(gone.person.channels).toHaveLength(1)
    expect((await ok(ctx, 'POST', `${ann}/channels`, gone.removed)).channels).toEqual(
      labelled.channels,
    )

    const { aliases } = await ok(ctx, 'POST', `${ann}/aliases`, { name: 'Annie' })
    const named = await ok(ctx, 'PATCH', `${ann}/aliases/${aliases[0]!.id}`, { name: 'Nan' })
    expect(named.aliases).toEqual([{ id: aliases[0]!.id, name: 'Nan', label: null }])
    const { removed } = await ok<Removed>(ctx, 'DELETE', `${ann}/aliases/${aliases[0]!.id}`)
    expect((await ok(ctx, 'POST', `${ann}/aliases`, removed)).aliases).toEqual(named.aliases)
  })

  it('is judged whole', async () => {
    const { ctx, acme, ann } = await setup()
    const { channels } = await ok(ctx, 'POST', `${ann}/channels`, {
      kind: 'email',
      value: 'ann@example.com',
    })
    const channel = `${ann}/channels/${channels[0]!.id}`
    expect((await ask(ctx, 'PATCH', channel, { kind: 'phone' })).statusCode).toBe(422)
    const { roles } = await ok(ctx, 'POST', `${ann}/roles`, {
      organisationId: acme,
      from: '2024-05',
    })
    const role = `${ann}/roles/${roles[0]!.id}`
    expect((await ask(ctx, 'PATCH', role, { to: '2024-01' })).statusCode).toBe(422)
    for (let i = 1; i < 20; i += 1) {
      await ok(ctx, 'POST', `${ann}/channels`, { kind: 'email', value: `ann${i}@example.com` })
    }
    const more = { kind: 'email', value: 'more@example.com' }
    expect((await ask(ctx, 'POST', `${ann}/channels`, more)).statusCode).toBe(422)
  })

  it("is not found on another person, and never takes another's id", async () => {
    const { ctx, ann } = await setup()
    const ben = (await createPerson(ctx, { name: 'Ben' })).id
    const mail = { kind: 'email', value: 'ann@example.com' }
    const { channels } = await ok(ctx, 'POST', `${ann}/channels`, mail)
    const { id } = channels[0]!
    expect((await ask(ctx, 'PATCH', `${ben}/channels/${id}`, { label: 'x' })).statusCode).toBe(404)
    expect((await ask(ctx, 'DELETE', `${ben}/channels/${id}`)).statusCode).toBe(404)
    const his = await ok(ctx, 'POST', `${ben}/channels`, { ...mail, id })
    expect(his.channels[0]!.id).not.toBe(id)
    expect((await ok(ctx, 'GET', ann)).channels).toEqual(channels)
  })

  it('two added at once are both there', async () => {
    const { ctx, ann } = await setup()
    await Promise.all(
      ['a', 'b', 'c'].map((n) =>
        ok(ctx, 'POST', `${ann}/channels`, { kind: 'email', value: `${n}@example.com` }),
      ),
    )
    expect((await ok(ctx, 'GET', ann)).channels).toHaveLength(3)
  })

  it('keeps its id when the whole list is written, with the ids or without', async () => {
    const { ctx, acme, birch, ann } = await setup()
    const put = (roles: object[]) => ok(ctx, 'PUT', `${ann}/roles`, { roles })
    const { roles } = await put([
      { organisationId: acme, title: 'Engineer' },
      { organisationId: birch },
    ])
    const [a, b] = roles.map(({ organisationName: _, ...r }) => r)
    expect((await put([b!, { ...a, title: 'Lead' }])).roles.map((r) => r.id)).toEqual([
      b!.id,
      a!.id,
    ])
    const bare = [{ organisationId: birch }, { organisationId: acme, title: 'Lead' }]
    expect((await put(bare)).roles.map((r) => r.id)).toEqual([b!.id, a!.id])
    const twice = await put([a!, a!])
    expect(new Set(twice.roles.map((r) => r.id)).size).toBe(2)
  })
})
