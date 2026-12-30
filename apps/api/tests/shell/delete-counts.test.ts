import type { DeletionCounts } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createTask,
} from '../helpers/builders'
import { setupWith, type Harness } from '../helpers/harness'

/** What a delete question counts: the numbers that go with a thing, and where it is named. */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const NOW = new Date('2026-12-16T12:00:00Z')
const setup = () => setupWith(cleanups, 'p@example.com', { clock: () => NOW })

const NOTHING: DeletionCounts = {
  savedLinks: 0,
  reminders: 0,
  connections: 0,
  connectionsWithWhy: 0,
  meetings: 0,
  messages: 0,
}

async function send<T = unknown>(
  ctx: Harness,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
): Promise<T> {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBeLessThan(300)
  return (res.body ? res.json() : undefined) as T
}

type End = { type: string; id: string }
const goes = async (ctx: Harness, { type, id }: End) =>
  (await send<{ goes: DeletionCounts }>(ctx, 'GET', `/relations?type=${type}&id=${id}&goes=true`))
    .goes

const save = (ctx: Harness, owner: End, url: string) =>
  send(ctx, 'POST', '/resources', { owner, url })
const remind = (ctx: Harness, on: End) =>
  send(ctx, 'PUT', `/reminders/${on.type}/${on.id}`, { onDay: '2026-12-20' })
const connect = (ctx: Harness, from: End, to: End, note?: string) =>
  send(ctx, 'POST', '/relations', { from, to, ...(note ? { note } : {}) })
const message = (ctx: Harness, parties: object[], channel = 'call') =>
  send(ctx, 'POST', '/communication', { direction: 'sent', channel, parties })

/** Two saved links, a reminder, and two hand links, one with its why, on `thing`. */
async function furnish(ctx: Harness, thing: End) {
  const other = await createPerson(ctx, { name: 'Other' })
  const second = await createOrganisation(ctx, { name: 'Elsewhere' })
  await save(ctx, thing, 'https://example.com/one')
  await save(ctx, thing, 'https://example.com/two')
  await remind(ctx, thing)
  await connect(ctx, thing, { type: 'person', id: other.id }, 'met at the fair')
  await connect(ctx, { type: 'organisation', id: second.id }, thing)
}

const OWN = { savedLinks: 2, reminders: 1, connections: 2, connectionsWithWhy: 1 }

describe('what a delete takes', () => {
  it('is not said unless asked for, and is nothing where nothing was put', async () => {
    const ctx = await setup()
    const person = await createPerson(ctx)
    const plain = await send<object>(ctx, 'GET', `/relations?type=person&id=${person.id}`)
    expect(plain).not.toHaveProperty('goes')
    expect(await goes(ctx, { type: 'person', id: person.id })).toEqual(NOTHING)
  })

  it('counts a person’s links, reminder, connections, meetings and messages', async () => {
    const ctx = await setup()
    const person = await createPerson(ctx, { name: 'Priya' })
    const end = { type: 'person', id: person.id }
    await furnish(ctx, end)
    await createMeeting(ctx, { attendeeIds: [person.id] })
    await createMeeting(ctx, { attendeeIds: [person.id], rrule: 'FREQ=WEEKLY' })
    await createMeeting(ctx)
    await message(ctx, [{ type: 'person', id: person.id }])
    const to = { type: 'address', address: 'a@example.com', role: 'to' }
    await message(ctx, [to, { type: 'person', id: person.id, role: 'bcc' }], 'email')
    await message(ctx, [{ type: 'address', address: 'b@example.com' }])

    expect(await goes(ctx, end)).toEqual({ ...OWN, meetings: 2, messages: 2 })
  })

  it('counts a series changed from a date on as one meeting of its attendee', async () => {
    const ctx = await setup()
    const person = await createPerson(ctx, { name: 'Priya' })
    const series = await createMeeting(ctx, {
      startsLocal: '2027-01-04T09:00',
      rrule: 'FREQ=WEEKLY',
      attendeeIds: [person.id],
    })
    await send(ctx, 'POST', `/meetings/${series.meetingId}/successors`, {
      from: '2027-01-11T09:00',
      startsLocal: '2027-01-11T10:00',
    })
    expect((await goes(ctx, { type: 'person', id: person.id })).meetings).toBe(1)
  })

  it('counts an organisation’s own things, and the messages it is on itself', async () => {
    const ctx = await setup()
    const org = await createOrganisation(ctx, { name: 'Harbour' })
    const end = { type: 'organisation', id: org.id }
    await furnish(ctx, end)
    const staff = await createPerson(ctx, { name: 'Staff' })
    await send(ctx, 'PUT', `/people/${staff.id}/roles`, {
      roles: [{ organisationId: org.id, title: 'Partner' }],
    })
    await message(ctx, [{ type: 'organisation', id: org.id }])
    // Through a role, not on the message: it stays on it when the organisation goes.
    await message(ctx, [{ type: 'person', id: staff.id }])

    expect(await goes(ctx, end)).toEqual({ ...OWN, meetings: 0, messages: 1 })
  })

  it('counts a project’s with those of its tasks and subtasks, a link between two once', async () => {
    const ctx = await setup()
    const project = await createProject(ctx, 'Move')
    const task = await createTask(ctx, project, 'Pack')
    const sub = await createTask(ctx, project, 'Boxes', task)
    const end = { type: 'project', id: project }
    await furnish(ctx, end)
    await save(ctx, { type: 'task', id: task }, 'https://example.com/task')
    await remind(ctx, { type: 'task', id: sub })
    await connect(ctx, { type: 'task', id: task }, { type: 'task', id: sub }, 'first this')
    // A task of another project is not counted.
    const elsewhere = await createTask(ctx, await createProject(ctx, 'Stay'), 'Stay put')
    await save(ctx, { type: 'task', id: elsewhere }, 'https://example.com/no')

    expect(await goes(ctx, end)).toEqual({
      ...NOTHING,
      savedLinks: 3,
      reminders: 2,
      connections: 3,
      connectionsWithWhy: 2,
    })
  })

  it('counts a task’s with those of its subtasks, a link between two once', async () => {
    const ctx = await setup()
    const project = await createProject(ctx, 'Move')
    const task = await createTask(ctx, project, 'Pack')
    const sub = await createTask(ctx, project, 'Boxes', task)
    const under = await createTask(ctx, project, 'Tape', sub)
    const end = { type: 'task', id: task }
    await furnish(ctx, end)
    await save(ctx, { type: 'task', id: sub }, 'https://example.com/sub')
    await remind(ctx, { type: 'task', id: under })
    await connect(ctx, end, { type: 'task', id: under }, 'last this')
    // A task beside it is not counted.
    const beside = await createTask(ctx, project, 'Labels')
    await save(ctx, { type: 'task', id: beside }, 'https://example.com/no')

    expect(await goes(ctx, end)).toEqual({
      ...NOTHING,
      savedLinks: 3,
      reminders: 2,
      connections: 3,
      connectionsWithWhy: 2,
    })
  })

  it('counts a message’s, the last of its thread too', async () => {
    const ctx = await setup()
    const sent = await send<{ id: string }>(ctx, 'POST', '/communication', {
      direction: 'sent',
      channel: 'call',
      parties: [{ type: 'address', address: 'b@example.com' }],
    })
    const end = { type: 'communication', id: sent.id }
    await furnish(ctx, end)
    expect(await goes(ctx, end)).toEqual({ ...NOTHING, ...OWN })
  })

  it('counts a reading item’s', async () => {
    const ctx = await setup()
    const item = await send<{ id: string }>(ctx, 'POST', '/reading', {
      kind: 'book',
      title: 'Read',
    })
    const end = { type: 'reading', id: item.id }
    await furnish(ctx, end)
    expect(await goes(ctx, end)).toEqual({ ...NOTHING, ...OWN })
  })

  it('counts a one-off meeting’s', async () => {
    const ctx = await setup()
    const meeting = await createMeeting(ctx)
    const end = { type: 'meeting', id: meeting.meetingId }
    await furnish(ctx, end)
    expect(await goes(ctx, end)).toEqual({ ...NOTHING, ...OWN })
  })

  it('counts every part of a series changed from a date on, asked of either', async () => {
    const ctx = await setup()
    const series = await createMeeting(ctx, {
      startsLocal: '2027-01-04T09:00',
      rrule: 'FREQ=WEEKLY',
    })
    const later = await send<{ meetingId: string }>(
      ctx,
      'POST',
      `/meetings/${series.meetingId}/successors`,
      { from: '2027-01-11T09:00', startsLocal: '2027-01-11T10:00' },
    )
    expect(later.meetingId).not.toBe(series.meetingId)
    await save(ctx, { type: 'meeting', id: series.meetingId }, 'https://example.com/earlier')
    await save(ctx, { type: 'meeting', id: later.meetingId }, 'https://example.com/later')
    for (const id of [series.meetingId, later.meetingId]) {
      expect(await goes(ctx, { type: 'meeting', id })).toEqual({ ...NOTHING, savedLinks: 2 })
    }
  })

  it('does not count as a saved link an address that shows as a connection', async () => {
    const ctx = await setup()
    const person = await createPerson(ctx, { name: 'Priya' })
    const org = await createOrganisation(ctx, { name: 'Harbour' })
    const end = { type: 'person', id: person.id }
    await save(ctx, end, `https://ctws.example.com/organisations/${org.id}`)
    await connect(ctx, end, { type: 'organisation', id: org.id })
    expect(await goes(ctx, end)).toMatchObject({ savedLinks: 0, connections: 1 })
  })
})
