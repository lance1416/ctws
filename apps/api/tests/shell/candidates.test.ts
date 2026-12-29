import type { CandidatesResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson } from '../helpers/builders'
import { type End, made, rowOf, tryPost } from '../helpers/connections'
import { type Harness, setupWith } from '../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function candidates(ctx: Harness, of: End, more: Record<string, string> = {}) {
  const query = new URLSearchParams({ view: 'candidates', ...of, connected: 'without', ...more })
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/links?${query}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return (res.json() as CandidatesResponse).candidates
}
const connect = async (ctx: Harness, from: End, to: End, more: object = {}) => {
  const res = await tryPost(ctx, '/api/v1/connections', { from, to, ...more })
  expect(res.statusCode, res.body).toBe(200)
}

describe('what a thing could still be connected to', () => {
  it('leaves out what a field or a link connects, and the Inbox, and still fills up', async () => {
    const ctx = await setupWith(cleanups)
    const paint = await made(ctx, '/api/v1/projects', { name: 'Paint' })
    const roof = await made(ctx, '/api/v1/projects', { name: 'Roof' })
    const people = []
    for (let i = 0; i < 12; i += 1) {
      people.push((await createPerson(ctx, { name: `P${String(i).padStart(2, '0')}` })).id)
    }
    const of: End = { type: 'project', id: paint }
    for (const id of people.slice(0, 5)) await connect(ctx, of, { type: 'person', id })
    await connect(ctx, of, { type: 'person', id: people[5]! }, { as: 'link' })

    const found = await candidates(ctx, of, { kinds: 'person' })
    expect(found.map((c) => c.id).sort()).toEqual(people.slice(6).sort())
    expect((await candidates(ctx, of, { kinds: 'project' })).map((c) => c.id)).toEqual([roof])
    const person: End = { type: 'person', id: people[0]! }
    expect((await candidates(ctx, person, { kinds: 'project' })).map((c) => c.id)).toEqual([roof])
  })

  it('still has what only a text connects', async () => {
    const ctx = await setupWith(cleanups)
    const ann = (await createPerson(ctx, { name: 'Ann' })).id
    const note = await made(ctx, '/api/v1/notes', { body: `See [@Ann](ctws://person/${ann}).` })
    const [of, far]: [End, End] = [
      { type: 'note', id: note },
      { type: 'person', id: ann },
    ]
    expect((await rowOf(ctx, of, far))?.reasons.map((r) => r.how)).toEqual(['mentioned'])
    expect((await candidates(ctx, of, { kinds: 'person' })).map((c) => c.id)).toEqual([ann])
  })

  it('leaves out every part of a series that is connected', async () => {
    const ctx = await setupWith(cleanups)
    const ann: End = { type: 'person', id: (await createPerson(ctx, { name: 'Ann' })).id }
    const { meetingId } = await createMeeting(ctx, { rrule: 'FREQ=WEEKLY;BYDAY=MO' })
    await connect(ctx, ann, { type: 'meeting', id: meetingId }, { as: 'link' })
    const res = await tryPost(ctx, `/api/v1/meetings/${meetingId}/successors`, {
      from: '2026-03-09T09:00',
      title: 'Weekly',
    })
    expect(res.statusCode, res.body).toBe(201)
    expect(await candidates(ctx, ann, { kinds: 'meeting' })).toEqual([])
  })

  it('needs to know to what', async () => {
    const ctx = await setupWith(cleanups)
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/links?view=candidates&connected=without',
      headers: ctx.authed,
    })
    expect(res.statusCode).toBe(400)
  })

  it('a connected project says when it is the Inbox', async () => {
    const ctx = await setupWith(cleanups)
    const inbox = (
      await ctx.app.inject({ method: 'GET', url: '/api/v1/projects', headers: ctx.authed })
    )
      .json<{ projects: { id: string; isInbox: boolean }[] }>()
      .projects.find((p) => p.isInbox)!.id
    const ann: End = { type: 'person', id: (await createPerson(ctx, { name: 'Ann' })).id }
    const paint = await made(ctx, '/api/v1/projects', { name: 'Paint' })
    for (const id of [inbox, paint])
      await connect(ctx, ann, { type: 'project', id }, { as: 'link' })
    expect(await rowOf(ctx, ann, { type: 'project', id: inbox })).toMatchObject({ isInbox: true })
    expect(await rowOf(ctx, ann, { type: 'project', id: paint })).toMatchObject({ isInbox: false })
  })
})
