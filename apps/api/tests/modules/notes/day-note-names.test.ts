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
    // The page of notes finds them the same.
    for (const [text, days] of [
      ['October 22', ['2025-10-22', '2026-10-22']],
      ['Oct 22, 2025', ['2025-10-22']],
      [then, ['2025-10-22']],
      ['October 23', []],
    ] as const) {
      const list = await get<{ notes: { day: string }[]; total: number }>(
        ctx,
        `/notes?q=${encodeURIComponent(text)}`,
      )
      expect(list.notes.map((n) => n.day).sort(), text).toEqual(days)
      expect(list.total, text).toBe(days.length)
    }
    const page = await get<Found>(ctx, '/search?q=Oct%2022&kind=note')
    expect(page.groups[0]!.total).toBe(2)
  })

  it('an untitled note of a meeting is in the page of notes by what it is called', async () => {
    const ctx = await setup()
    const post = async <T>(url: string, payload: object) =>
      (
        await ctx.app.inject({
          method: 'POST',
          url: `/api/v1${url}`,
          headers: ctx.authed,
          payload,
        })
      ).json<T>()
    const meeting = await post<{ meetingId: string }>('/meetings', {
      title: 'Atlas weekly',
      startsLocal: '2026-10-05T10:00',
      timeZone: 'UTC',
      durationMinutes: 30,
    })
    await post('/notes', {
      body: 'Budget first',
      anchor: { type: 'meeting', id: meeting.meetingId, occurrenceId: '2026-10-05T10:00' },
    })
    // A day that does not exist, as only another client sends: no search fails on it.
    await post('/notes', {
      body: 'Nowhere',
      anchor: { type: 'meeting', id: meeting.meetingId, occurrenceId: '2026-02-30T10:00' },
    })
    for (const [text, total] of [
      ['atlas weekly, oct', 1],
      ['Atlas weekly, Oct 5', 1],
      ['budget', 1],
      ['Atlas weekly, Oct 6', 0],
    ] as const)
      expect(
        (await get<{ total: number }>(ctx, `/notes?q=${encodeURIComponent(text)}`)).total,
        text,
      ).toBe(total)
    expect((await found(ctx, 'Atlas weekly, Oct 5')).total).toBe(1)
  })

  it('has the year by the account’s day, not the server’s', async () => {
    // New Year in Shanghai; still the old one in UTC.
    const ctx = await setup('2026-12-31T20:00:00Z', 'Asia/Shanghai')
    await write(ctx, '2026-12-31', 'eve')
    await write(ctx, '2027-01-01', 'first')
    expect((await found(ctx, 'eve')).names).toEqual(['Notes on Thursday, December 31, 2026'])
    expect((await found(ctx, 'first')).names).toEqual(['Notes on Friday, January 1'])
  })

  it('finds after the words what is found only by a name that is no date asked for', async () => {
    let now = new Date('2026-10-01T12:00:00Z')
    const ctx = await setupWith(cleanups, undefined, { clock: () => now })
    for (const [title, body] of [
      ['Release notes', 'for the 20 of us'],
      ['Autumn', 'the plan for october'],
    ]) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/notes',
        headers: ctx.authed,
        payload: { title, body },
      })
      expect(res.statusCode, res.body).toBe(201)
    }
    // Written later, so they come first where nothing else tells them apart.
    now = new Date('2026-10-23T12:00:00Z')
    await write(ctx, '2026-10-22', 'Ship the draft')
    await write(ctx, '2026-10-21', 'Took notes for 20 minutes')
    const named = 'Notes on Thursday, October 22'
    const said = 'Notes on Wednesday, October 21'
    for (const text of ['notes', '20']) {
      const { names, total } = await found(ctx, text)
      expect(names, text).toEqual([expect.anything(), expect.anything(), named])
      expect(names.slice(0, 2).sort(), text).toEqual([said, 'Release notes'].sort())
      expect(total, text).toBe(3)
    }
    // A date asked for is answered by the days' names, as before.
    for (const text of ['October', 'Oct 22', 'October 22', '2026-10-22', named])
      expect((await found(ctx, text)).names[0], text).toMatch(/^Notes on /)
    expect((await found(ctx, 'October')).names.at(-1)).toBe('Autumn')
  })

  it('asked for in full is that day first, and another only for its words', async () => {
    const ctx = await setup('2026-12-23T12:00:00Z')
    // The oldest written last: the year decides, not what was written lately.
    for (const day of ['2026-12-02', '2025-12-02']) await write(ctx, day, 'Quiet')
    for (const day of ['2026-12-20', '2026-12-21', '2026-12-22']) await write(ctx, day, 'Busy')
    // Written last, so it would come first where nothing else told them apart.
    await write(ctx, '2026-12-19', 'Moved to Dec 2')
    const current = 'Notes on Wednesday, December 2'
    const last = 'Notes on Tuesday, December 2, 2025'
    const said = 'Notes on Saturday, December 19'
    const short = await found(ctx, 'Dec 2')
    expect(short).toEqual({ names: [current, last, said], total: 3 })
    for (const text of ['December 2', '2 Dec', 'dec 2nd', '2 December', 'Dec. 2']) {
      const { names } = await found(ctx, text)
      expect(names.slice(0, 2), text).toEqual([current, last])
      expect(
        names.filter((n) => n !== current && n !== last && n !== said),
        text,
      ).toEqual([])
    }
    for (const [text, name] of [
      ['2026-12-2', current],
      ['2026-12-02', current],
      ['2 December 2025', last],
      ['Dec 2, 2026', current],
      [current, current],
    ])
      expect(await found(ctx, text!), text).toEqual({ names: [name], total: 1 })
    expect((await found(ctx, 'Dec 22')).names).toEqual(['Notes on Tuesday, December 22'])
  })

  it('is what is left of a deleted one, with its year', async () => {
    const ctx = await setup()
    const made = async (day: string) => {
      await write(ctx, day, '# Ship\nthe draft')
      return (await get<{ note: { id: string } }>(ctx, `/notes/days/${day}`)).note.id
    }
    const blanked = await made('2026-10-22')
    await write(ctx, '2026-10-22', '')
    const deleted = await made('2026-10-21')
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/notes/${deleted}`, headers: ctx.authed })
    expect((await get<{ title: string }>(ctx, `/tombstones/note/${blanked}`)).title).toBe(
      'Notes on Thursday, October 22, 2026',
    )
    expect((await get<{ title: string }>(ctx, `/tombstones/note/${deleted}`)).title).toBe(
      'Notes on Wednesday, October 21, 2026',
    )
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
