import type { PersonId, ProjectId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson, createProject } from '../helpers/builders'
import { setupWith, type Harness } from '../helpers/harness'

/** Postgres holds no NUL character: a request with one is the sender's mistake, not a 500. */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const BAD = 'before\u0000after'

async function setup() {
  const ctx = await setupWith(cleanups, 'me@example.com')
  const project = await createProject(ctx, 'Atlas')
  const who = await createPerson(ctx, { name: 'Ada' })
  return { ctx, project, who: who.id }
}

const writes: [string, (p: ProjectId, who: PersonId) => [string, object]][] = [
  ['a note', () => ['/api/v1/notes', { body: BAD }]],
  ['a task', (p) => ['/api/v1/tasks', { projectId: p, title: BAD }]],
  [
    'a message',
    (_, who) => [
      '/api/v1/communication',
      { direction: 'sent', channel: 'call', parties: [{ type: 'person', id: who }], body: BAD },
    ],
  ],
  [
    'a resource',
    (p) => [
      '/api/v1/resources',
      { owner: { type: 'project', id: p }, url: 'https://example.org/', name: BAD },
    ],
  ],
]

const refused = async (ctx: Harness, method: 'GET' | 'POST', url: string, payload?: object) => {
  const res = await ctx.app.inject({
    method,
    url,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })
  expect(res.statusCode, res.body).toBe(400)
  expect(res.json().detail).toBe('Text cannot contain the NUL character (U+0000).')
}

describe('a NUL character', () => {
  it.each(writes)('in %s is refused with a sentence', async (_, request) => {
    const { ctx, project, who } = await setup()
    await refused(ctx, 'POST', ...request(project, who))
  })

  it('in a search is refused too', async () => {
    const { ctx } = await setup()
    await refused(ctx, 'GET', '/api/v1/search?q=a%00b')
  })
})
