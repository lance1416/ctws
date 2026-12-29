import type { PersonId, ProjectId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createOrganisation, createPerson, createProject } from '../helpers/builders'
import { setupWith, type Harness } from '../helpers/harness'

/** A value nothing can hold is the sender's mistake, and answered so, not a 500. */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await setupWith(cleanups, 'me@example.com')
  const project = await createProject(ctx, 'Atlas')
  const person = await createPerson(ctx, { name: 'Ada' })
  const organisation = await createOrganisation(ctx, { name: 'Acme' })
  const meeting = await createMeeting(ctx)
  return { ctx, project, who: person.id, organisation: organisation.id, meeting: meeting.meetingId }
}

type Made = Awaited<ReturnType<typeof setup>>
type Request = [method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object]

const send = (ctx: Harness, [method, url, payload]: Request) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })

const message = (who: PersonId, fields: object) => ({
  direction: 'sent',
  channel: 'call',
  parties: [{ type: 'person', id: who }],
  ...fields,
})

const task = (project: ProjectId, fields: object) => ({ projectId: project, title: 'T', ...fields })

const refused: [string, (m: Made) => Request][] = [
  // A local time with no T.
  [
    'a meeting starting at "x"',
    () => [
      'POST',
      '/meetings',
      { title: 'M', startsLocal: 'x', timeZone: 'UTC', durationMinutes: 30 },
    ],
  ],
  ['a change from "x"', (m) => ['POST', `/meetings/${m.meeting}/successors`, { from: 'x' }]],
  ['cancelling from "x"', (m) => ['DELETE', `/meetings/${m.meeting}/occurrences?from=x`]],
  [
    'an occurrence "2027-01-11"',
    (m) => ['PATCH', `/meetings/${m.meeting}/occurrences/2027-01-11`, { durationMinutes: 30 }],
  ],
  // Instants and months outside what is stored.
  [
    'a message in year 0',
    (m) => ['POST', '/communication', message(m.who, { occurredAt: '0000-01-01T00:00:00Z' })],
  ],
  [
    'a message in year 1',
    (m) => ['POST', '/communication', message(m.who, { occurredAt: '0001-01-01T00:00:00Z' })],
  ],
  [
    'a deadline in year 10000',
    (m) => ['POST', '/tasks', task(m.project, { dueAt: '9999-12-31T23:59:59-14:00' })],
  ],
  [
    'a role from year 0',
    (m) => [
      'PUT',
      `/people/${m.who}/roles`,
      { roles: [{ organisationId: m.organisation, from: '0000-01' }] },
    ],
  ],
  // A day with no day after it.
  ['the messages of the last day', () => ['GET', '/communication?view=day&day=9999-12-31']],
  ['threads up to the last day', () => ['GET', '/communication/threads?to=9999-12-31']],
  ['the tasks of the last day', () => ['GET', '/tasks?view=day&day=9999-12-31']],
  ['what the last day left untouched', () => ['GET', '/tasks?view=untouched-plan&day=9999-12-31']],
  ['what was finished on the last day', () => ['GET', '/reading?view=finished&day=9999-12-31']],
  // Half of a surrogate pair.
  ['half a character in a note', () => ['POST', '/notes', { body: 'a\ud800b' }]],
  ['half a character in a title', (m) => ['POST', '/tasks', task(m.project, { title: 'a\udc00' })]],
]

describe('a value out of range', () => {
  it.each(refused)('%s is refused', async (_, request) => {
    const made = await setup()
    const res = await send(made.ctx, request(made))
    expect(res.statusCode, res.body).toBe(400)
  })

  it('leaves a whole character, and the years at each end, as they are', async () => {
    const { ctx, project, who } = await setup()
    for (const request of [
      ['POST', '/notes', { body: 'a 😀 b' }],
      ['POST', '/communication', message(who, { occurredAt: '1000-01-02T00:00:00Z' })],
      ['POST', '/tasks', task(project, { dueAt: '9998-12-31T00:00:00Z' })],
    ] as Request[]) {
      const res = await send(ctx, request)
      expect(res.statusCode, res.body).toBe(201)
    }
    const res = await send(ctx, ['GET', '/communication?view=day&day=9998-12-31'])
    expect(res.statusCode, res.body).toBe(200)
  })
})
