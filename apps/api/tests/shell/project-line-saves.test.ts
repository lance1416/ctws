import type { ProjectId } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject } from '../helpers/builders'
import { setupWith, type Harness } from '../helpers/harness'

/**
 * A save of a week's line that its page called back can still arrive after the one sent in its
 * place: the saves of one editor keep the order they were made in.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const WEEK = '2026-10-19'
const EDITOR = 'editor-one-0001'

async function setup() {
  const ctx = await setupWith(cleanups)
  return { ctx, project: await createProject(ctx) }
}

const put = (
  ctx: Harness,
  project: ProjectId,
  line: string | null,
  n?: number,
  { week = WEEK, editor = EDITOR } = {},
) =>
  ctx.app.inject({
    method: 'PUT',
    url: `/api/v1/projects/${project}/weeks/${week}`,
    headers: { ...ctx.authed, ...(n === undefined ? {} : { 'x-ctws-save': `${editor}:${n}` }) },
    payload: { line },
  })

const stored = async (ctx: Harness, week = WEEK) =>
  (await ctx.app.inject({ url: `/api/v1/projects/lines?week=${week}`, headers: ctx.authed }))
    .json<{ lines: { line: string }[] }>()
    .lines.map((l) => l.line)

describe("the order of a week line's saves", () => {
  it('leaves the later words when an earlier save arrives after them', async () => {
    const { ctx, project } = await setup()
    await put(ctx, project, 'One two', 3)
    const late = await put(ctx, project, 'One', 2)
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toMatchObject({ id: project, latestLine: { line: 'One two' } })
    expect(await stored(ctx)).toEqual(['One two'])
    // Nor does a late blank one take the line away.
    expect((await put(ctx, project, null, 1)).statusCode).toBe(200)
    expect(await stored(ctx)).toEqual(['One two'])
  })

  it('does not say again a line that a later save took away', async () => {
    const { ctx, project } = await setup()
    await put(ctx, project, 'One', 1)
    await put(ctx, project, null, 3)
    const late = await put(ctx, project, 'One two', 2)
    expect(late.statusCode, late.body).toBe(200)
    expect(late.json()).toMatchObject({ latestLine: null })
    expect(await stored(ctx)).toEqual([])
  })

  it('is kept for each week, project and editor by itself', async () => {
    const { ctx, project } = await setup()
    const other = await createProject(ctx, 'Q')
    await put(ctx, project, 'Five', 5)
    await put(ctx, other, 'Two', 2)
    await put(ctx, project, 'Next week', 1, { week: '2026-10-26' })
    expect(await stored(ctx)).toEqual(expect.arrayContaining(['Five', 'Two']))
    expect(await stored(ctx, '2026-10-26')).toEqual(['Next week'])
    await put(ctx, project, 'From a new page', 1, { editor: 'editor-two-0002' })
    expect(await stored(ctx)).toContain('From a new page')
  })

  it('answers first saves that meet, and keeps the last made', async () => {
    const { ctx, project } = await setup()
    const all = Array.from({ length: 20 }, (_, i) => i + 1)
    const numbered = await Promise.all(all.map((n) => put(ctx, project, `words ${n}`, n)))
    expect(numbered.map((a) => a.statusCode)).toEqual(all.map(() => 200))
    expect(await stored(ctx)).toEqual(['words 20'])
    const bare = await Promise.all(
      all.map((n) =>
        put(ctx, project, n % 2 ? null : `words ${n}`, undefined, { week: '2026-11-02' }),
      ),
    )
    expect(bare.map((a) => a.statusCode)).toEqual(all.map(() => 200))
  })
})
