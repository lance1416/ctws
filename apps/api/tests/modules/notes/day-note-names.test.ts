import type { LinkCandidate, RelationsResponse, TimelineEntry } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/** A day's note is called by its date everywhere, and found by it. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Found = { groups: { type: string; total: number; items: LinkCandidate[] }[] }

const setup = (at = '2026-10-23T12:00:00Z', timezone = 'UTC') =>
  setupWith(cleanups, undefined, { clock: () => new Date(at), timezone })

async function write(ctx: Harness, day: string, body: string) {
  const res = await ctx.app.inject({
    method: 'PUT',
    url: `/api/v1/notes/days/${day}`,
    headers: ctx.authed,
    payload: { body },
  })
  expect(res.statusCode, res.body).toBe(200)
}

const get = async <T>(ctx: Harness, url: string) =>
  (await ctx.app.inject({ url: `/api/v1${url}`, headers: ctx.authed })).json<T>()

/** The notes a search finds: their names, and the count said of them. */
async function found(ctx: Harness, text: string) {
  const { groups } = await get<Found>(ctx, `/search?q=${encodeURIComponent(text)}`)
  const notes = groups.find((g) => g.type === 'note')
  return { names: (notes?.items ?? []).map((i) => i.title), total: notes?.total ?? 0 }
}

describe("a day note's name", () => {
  it('is what a search finds it by, as its words are', async () => {
    const ctx = await setup()
    await write(ctx, '2026-10-22', 'Ship the draft')
    await write(ctx, '2025-10-22', 'Last year')
    const now = 'Notes on Thursday, October 22'
    const then = 'Notes on Wednesday, October 22, 2025'
    for (const text of ['October 22', 'oct 22', 'Notes on'])
      expect(await found(ctx, text), text).toEqual({
        names: expect.arrayContaining([now, then]),
        total: 2,
      })
    for (const [text, name] of [
      ['2026-10-22', now],
      [now, now],
      [then, then],
      ['Thursday', now],
      ['ship the draft', now],
    ])
      expect(await found(ctx, text!), text).toEqual({ names: [name], total: 1 })
    expect(await found(ctx, 'October 23')).toEqual({ names: [], total: 0 })
    const page = await get<Found>(ctx, '/search?q=Oct%2022&kind=note')
    expect(page.groups[0]!.total).toBe(2)
  })

  it('has the year by the account’s day, not the server’s', async () => {
    // New Year in Shanghai; still the old one in UTC.
    const ctx = await setup('2026-12-31T20:00:00Z', 'Asia/Shanghai')
    await write(ctx, '2026-12-31', 'eve')
    await write(ctx, '2027-01-01', 'first')
    expect((await found(ctx, 'eve')).names).toEqual(['Notes on Thursday, December 31, 2026'])
    expect((await found(ctx, 'first')).names).toEqual(['Notes on Friday, January 1'])
  })

  it('is said where the note is mentioned from', async () => {
    const ctx = await setup()
    const ada = await createPerson(ctx, { name: 'Ada' })
    await write(ctx, '2026-10-22', `Asked [@Ada](ctws://person/${ada.id}) about it.`)
    const name = 'Notes on Thursday, October 22'
    const about = `type=person&id=${ada.id}`
    const { groups } = await get<RelationsResponse>(ctx, `/relations?${about}`)
    expect(groups.flatMap((g) => g.items.map((i) => i.title))).toEqual([name])
    const { entries } = await get<{ entries: TimelineEntry[] }>(ctx, `/timeline?${about}`)
    expect(entries.flatMap((e) => (e.kind === 'mention' ? [e.from.title] : []))).toEqual([name])
  })
})
