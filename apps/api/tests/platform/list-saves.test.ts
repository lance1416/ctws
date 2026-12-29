import type { ProjectId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject } from '../helpers/builders'
import { setupWith, type Harness } from '../helpers/harness'

/** A list saved whole, by several tabs at once: each save takes its turn. */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await setupWith(cleanups, 'me@example.com')
  const project: ProjectId = await createProject(ctx, 'Atlas')
  return { ctx, project }
}

const send = (ctx: Harness, [method, url, payload]: ['GET' | 'PUT', string, object?]) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })

describe('the same list saved several times at once', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `name ${i}` }))

  it('of circles is saved each time', async () => {
    const { ctx } = await setup()
    const all = await Promise.all(
      Array.from({ length: 5 }, () => send(ctx, ['PUT', '/people/circles', { circles: names(8) }])),
    )
    expect(all.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200])
  })

  it("of a project's stages is saved each time", async () => {
    const { ctx, project } = await setup()
    const all = await Promise.all(
      Array.from({ length: 5 }, () =>
        send(ctx, ['PUT', `/projects/${project}/stages`, { stages: names(8) }]),
      ),
    )
    expect(all.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200])
    const stored = await send(ctx, ['GET', '/projects'])
    const atlas = stored.json().projects.find((p: { id: string }) => p.id === project)
    expect(atlas.stages).toHaveLength(8)
  })
})
