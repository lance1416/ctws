import type { PersonResponse, timelineResponse } from '@ctws/contracts'
import type { z } from 'zod'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../helpers/builders'
import { made, tryPost } from '../helpers/connections'
import { type Harness, setupWith } from '../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

/** A clock that moves only when told, and a second for each write. */
async function setup() {
  let now = new Date('2026-06-10T12:00:00Z').getTime()
  const ctx = await setupWith(cleanups, undefined, { clock: () => new Date((now += 1000)) })
  return { ctx, wait: (seconds: number) => (now += seconds * 1000) }
}
async function write(
  ctx: Harness,
  method: 'PATCH' | 'POST' | 'DELETE',
  url: string,
  body?: object,
) {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(body ? { payload: body } : {}),
  })
  expect(res.statusCode, res.body).toBeLessThan(300)
  return res
}
async function changes(ctx: Harness, type: string, id: string) {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/timeline?type=${type}&id=${id}&kinds=change`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return (res.json() as z.infer<typeof timelineResponse>).entries.flatMap((e) =>
    e.kind === 'change' && e.event.type !== 'created' ? [e.event] : [],
  )
}

describe('a change taken back at once', () => {
  it('leaves no line in the timeline, nor does taking it back', async () => {
    const { ctx } = await setup()
    const id = await made(ctx, '/api/v1/organisations', { name: 'Acme' })
    const set = (type: string | null) => write(ctx, 'PATCH', `/organisations/${id}`, { type })
    await set('Vendor')
    await set('Client')
    await set('Vendor')
    expect(await changes(ctx, 'organisation', id)).toEqual([
      { type: 'field_changed', payload: { field: 'type', from: null, to: 'Vendor' } },
    ])
    await set(null)
    expect(await changes(ctx, 'organisation', id)).toEqual([])
  })

  it('has its lines when it was put back later', async () => {
    const { ctx, wait } = await setup()
    const id = await made(ctx, '/api/v1/organisations', { name: 'Acme' })
    await write(ctx, 'PATCH', `/organisations/${id}`, { type: 'Vendor' })
    wait(300)
    await write(ctx, 'PATCH', `/organisations/${id}`, { type: null })
    expect(await changes(ctx, 'organisation', id)).toHaveLength(2)
  })

  it('takes back only its own field, whatever changed in between', async () => {
    const { ctx } = await setup()
    const { id } = await createPerson(ctx, { name: 'Ann' })
    await write(ctx, 'PATCH', `/people/${id}`, { city: 'Oslo' })
    await write(ctx, 'PATCH', `/people/${id}`, { gender: 'female' })
    await write(ctx, 'PATCH', `/people/${id}`, { city: null })
    expect(await changes(ctx, 'person', id)).toEqual([
      { type: 'field_changed', payload: { field: 'gender', from: null, to: 'female' } },
    ])
  })

  it('holds for a role, and for a connection and its removal', async () => {
    const { ctx, wait } = await setup()
    const acme = await made(ctx, '/api/v1/organisations', { name: 'Acme' })
    const { id } = await createPerson(ctx, { name: 'Ann' })
    const role = { organisationId: acme, title: 'Engineer', from: '2024-01' }
    const { roles } = (
      await write(ctx, 'POST', `/people/${id}/roles`, role)
    ).json() as PersonResponse
    wait(300)
    const { removed } = (
      await write(ctx, 'DELETE', `/people/${id}/roles/${roles[0]!.id}`)
    ).json() as { removed: object }
    await write(ctx, 'POST', `/people/${id}/roles`, removed)
    expect((await changes(ctx, 'person', id)).map((e) => e.type)).toEqual(['role_added'])

    const paint = await made(ctx, '/api/v1/projects', { name: 'Paint' })
    const link = await tryPost(ctx, '/api/v1/connections', {
      from: { type: 'organisation', id: acme },
      to: { type: 'project', id: paint },
      as: 'link',
    })
    expect(await changes(ctx, 'project', paint)).toHaveLength(1)
    const steps = (link.json() as { undo: object[] }).undo
    await write(ctx, 'POST', '/connections/undo', { steps })
    expect(await changes(ctx, 'project', paint)).toEqual([])
    expect(await changes(ctx, 'organisation', acme)).toEqual([])
  })
})
