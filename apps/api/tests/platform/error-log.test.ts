import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setupWith, web } from '../helpers/harness'
import { memoryStore } from '../helpers/worlds'

/** What the server fails at leaves one line that says where, and nothing a person typed. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const stop of cleanups.splice(0)) await stop()
})

describe('the log of a failed request', () => {
  it('names the route, status, request and cause, and none of the words sent', async () => {
    const ctx = await setupWith(cleanups, 'someone@example.com')
    await ctx.db.execute(sql`alter table meetings rename to meetings_elsewhere`)
    const lines = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/meetings',
      headers: web(ctx),
      payload: {
        title: 'Private words',
        startsLocal: '2026-10-20T09:00',
        timeZone: 'UTC',
        durationMinutes: 30,
      },
    })

    expect(res.statusCode).toBe(500)
    expect(lines).toHaveBeenCalledTimes(1)
    const line = String(lines.mock.calls[0]![0])
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      requestId: expect.any(String),
      method: 'POST',
      route: '/api/v1/meetings',
      status: 500,
      cause: { name: 'Error', cause: { code: '42P01' } },
    })
    expect(line).not.toMatch(/Private words|someone@example.com|insert into|session=/i)
  })

  it('says nothing of a request it refuses', async () => {
    const ctx = await setupWith(cleanups, 'someone@example.com')
    const lines = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/meetings',
      headers: web(ctx),
      payload: {},
    })
    expect(res.statusCode).toBe(400)
    expect(lines).not.toHaveBeenCalled()
  })
})

describe('the log of the work of each minute', () => {
  it('names each clean-up that failed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { store } = memoryStore()
    const ctx = await setupWith(cleanups, 'someone@example.com', { storage: store })
    for (const table of ['deletions', 'workspaces', 'file_deletes'])
      await ctx.db.execute(sql.raw(`alter table ${table} rename to ${table}_elsewhere`))
    const lines: string[] = []
    vi.spyOn(console, 'error').mockImplementation((line) => void lines.push(String(line)))

    vi.advanceTimersByTime(60_000)
    await vi.waitFor(() => expect(lines).toHaveLength(3))
    const said = lines.map((line) => JSON.parse(line) as { work: string })
    expect(said.sort((x, y) => x.work.localeCompare(y.work))).toMatchObject(
      ['deletions', 'files', 'teams'].map((work) => ({
        level: 'error',
        work,
        cause: { cause: { code: '42P01' } },
      })),
    )
    expect(lines.join()).not.toMatch(/select|from /i)
  })
})
