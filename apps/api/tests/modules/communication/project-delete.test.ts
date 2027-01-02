import type { ProjectId, WorkspaceId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../src/platform/db/client'
import { deleteProject } from '../../../src/shell/projects/service'
import { createProject } from '../../helpers/builders'
import { expectBlockedWhile, type Harness } from '../../helpers/harness'
import { call, say, setup } from './helpers'

/**
 * Something filed in a project while the project is being deleted: it waits for the delete, and
 * then there is no such project. It never fails on the row that went.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Request = [method: 'POST' | 'PATCH', url: string, body: object]

const message = {
  direction: 'sent',
  channel: 'email',
  parties: [{ type: 'address', address: 'a@example.org', role: 'to' }],
}

const writers: [string, (ctx: Harness, project: ProjectId) => Promise<Request>][] = [
  ['a new message', async (_, projectId) => ['POST', '/communication', { ...message, projectId }]],
  [
    'a message moved into it',
    async (ctx, projectId) => {
      const made = await say(ctx, message)
      return ['PATCH', `/communication/${made.id}`, { projectId }]
    },
  ],
  [
    'a meeting',
    async (_, projectId) => [
      'POST',
      '/meetings',
      {
        title: 'Sync',
        startsLocal: '2026-03-02T09:00',
        timeZone: 'UTC',
        durationMinutes: 30,
        projectId,
      },
    ],
  ],
  ['a task', async (_, projectId) => ['POST', '/tasks', { projectId, title: 'Late' }]],
]

describe('a project being deleted', () => {
  it.each(writers)('is not found by %s that was waiting for it', async (_, request) => {
    const { ctx } = await setup(cleanups)
    const project = await createProject(ctx, 'Atlas')
    const [method, url, body] = await request(ctx, project)
    const me = await ctx.app.inject({ url: '/api/v1/auth/me', headers: ctx.authed })
    const { workspaceId } = me.json() as { workspaceId: WorkspaceId }
    const res = await expectBlockedWhile(
      ctx,
      // The delete itself, its transaction held open.
      (tx) =>
        deleteProject(
          tx as unknown as Db,
          { workspaceId, isTeam: false, zone: 'UTC', by: null, now: new Date() },
          project,
          [],
        ),
      async () => call(ctx, method, url, body),
    )
    expect(res.statusCode, res.body).toBe(404)
  })
})
