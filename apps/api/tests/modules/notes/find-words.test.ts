import type { CandidatesResponse, NoteResponse, SearchEverythingResponse } from '@ctws/contracts'
import { afterEach, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import { appWithUser, type Harness } from '../../helpers/harness'

/** A note is found by its words as they are read, whatever marks stand among them. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await appWithUser()
  cleanups.push(ctx.stop)
  return ctx
}

async function get<T>(ctx: Harness, url: string): Promise<T> {
  const res = await ctx.app.inject({ url: `/api/v1${url}`, headers: ctx.authed })
  expect(res.statusCode, res.body).toBe(200)
  return res.json<T>()
}

async function write(ctx: Harness, title: string | null, body: string) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/notes',
    headers: ctx.authed,
    payload: { title, body },
  })
  expect(res.statusCode, res.body).toBe(201)
}

/** What the search of everything finds among notes, and how many it says there are. */
async function searched(ctx: Harness, text: string) {
  const q = encodeURIComponent(text)
  const { groups } = await get<SearchEverythingResponse>(ctx, `/search?q=${q}&notes=true`)
  const notes = groups.find((g) => g.type === 'note')
  const items = (notes?.items ?? []).map((i) => [i.title, i.excerpt])
  expect(notes?.total ?? 0).toBe(items.length)
  return items
}

/** What the find of the page of notes leaves. */
const listed = async (ctx: Harness, text: string) =>
  (await get<{ notes: NoteResponse[] }>(ctx, `/notes?q=${encodeURIComponent(text)}`)).notes.map(
    (n) => n.title,
  )

it('finds a phrase through every mark, and shows it without them', async () => {
  const ctx = await setup()
  const mira = await createPerson(ctx, { name: 'Mira Chen' })
  const bodies = {
    Bold: 'Ask **Mira** about [the plan](https://example.com/zebra) soon',
    Mention: `Then ask [@Mira Chen](ctws://person/${mira.id}) which form`,
    Boxed: `- [ ] [@Mira Chen](ctws://person/${mira.id}) and ([@Mira Chen](ctws://person/${mira.id})) sign`,
    Joined: `已经问[@王芳](ctws://person/${mira.id})了吗`,
    Box: '# Day\n\n- [ ] Book the *big* room\n- [x] Send __the__ ~~old~~ agenda',
    Table: '| Owner | Work |\n| --- | :-: |\n| **Sam** | Draft `v2` spec |',
    Quote: '> Buy milk\n> and bread\n\n1. Call home',
    Comma: 'With **Olga**, then _Piotr_.',
    Chinese: '这是**重点**内容，不要忘记',
    Code: 'Run `git  status` in\n\n```sh\nls **/snake_case.ts\n```',
  }
  for (const [title, body] of Object.entries(bodies)) await write(ctx, title, body)
  for (const [text, title, excerpt] of [
    ['Ask Mira about the plan', 'Bold', 'Ask Mira about the plan soon'],
    ['ask @mira chen which', 'Mention', 'Then ask @Mira Chen which form'],
    ['then ask mira chen which', 'Mention', 'Then ask @Mira Chen which form'],
    ['mira chen and (mira chen) sign', 'Boxed', '@Mira Chen and (@Mira Chen) sign'],
    ['(mira chen) sign', 'Boxed', '@Mira Chen and (@Mira Chen) sign'],
    ['(@mira chen) sign', 'Boxed', '@Mira Chen and (@Mira Chen) sign'],
    ['问王芳了', 'Joined', '已经问@王芳了吗'],
    ['问@王芳了', 'Joined', '已经问@王芳了吗'],
    ['the big room', 'Box', 'Day Book the big room Send the old agenda'],
    ['the old agenda', 'Box', '…big room Send the old agenda'],
    ['book the big room send', 'Box', 'Day Book the big room Send the old agenda'],
    ['draft v2 spec', 'Table', 'Owner Work Sam Draft v2 spec'],
    ['sam draft', 'Table', 'Owner Work Sam Draft v2 spec'],
    ['milk and bread', 'Quote', 'Buy milk and bread Call home'],
    ['bread call home', 'Quote', 'Buy milk and bread Call home'],
    ['Olga, then Piotr.', 'Comma', 'With Olga, then Piotr.'],
    ['是重点内', 'Chinese', '这是重点内容，不要忘记'],
    // As they are written, too.
    ['Ask **Mira**', 'Bold', 'Ask **Mira** about the plan soon'],
    ['snake_case', 'Code', 'Run git status in ls **/snake_case.ts'],
  ] as const) {
    expect(await searched(ctx, text), text).toEqual([[title, excerpt]])
    expect(await listed(ctx, text), text).toEqual([title])
  }
  // Neither an address, nor words that do not follow one another, nor two words run together.
  for (const text of ['zebra', 'plan zebra', 'Ask the plan', 'Mira Ask', 'AskMira', 'snakecase']) {
    expect(await searched(ctx, text), text).toEqual([])
    expect(await listed(ctx, text), text).toEqual([])
  }
  // An `@` that is part of a word is read as it is.
  await write(ctx, 'Address', 'Write to olga@example.org, then [olga@work](https://example.com)')
  expect(await searched(ctx, 'olga example')).toEqual([])
  expect(await searched(ctx, 'olgawork')).toEqual([])
  expect(await listed(ctx, 'then olga@work')).toEqual(['Address'])
})

it('gives a picker the notes found by their words, and those found as they are stored', async () => {
  const ctx = await setup()
  const mira = await createPerson(ctx, { name: 'Mira Chen' })
  const body = `- [ ] Ask **Mira** about [the plan](https://example.com/zebra)\n- with [@Mira Chen](ctws://person/${mira.id}) today`
  await write(ctx, null, body)
  const day = await ctx.app.inject({
    method: 'PUT',
    url: '/api/v1/notes/days/2026-10-22',
    headers: ctx.authed,
    payload: { body: 'We ask **Mira** about __the__ plan' },
  })
  expect(day.statusCode, day.body).toBe(200)
  const picked = async (text: string) => {
    const q = encodeURIComponent(text)
    const url = `/links?view=candidates&kinds=note&q=${q}`
    return (await get<CandidatesResponse>(ctx, url)).candidates.map((c) => c.title)
  }
  const name = 'Ask Mira about the plan'
  const ofDay = expect.stringContaining('October 22')
  expect(await picked('')).toEqual(expect.arrayContaining([name, ofDay]))
  expect(await picked('ask mira about the plan')).toEqual(expect.arrayContaining([name, ofDay]))
  for (const text of [
    'about the plan with @mira chen today',
    'about the plan with mira chen today',
    // As stored: an address, and the marks.
    'zebra',
    'example.com/zebra',
    mira.id,
    'about [the plan](https',
    '- [ ] ask **mira**',
  ])
    expect(await picked(text), text).toEqual([name])
  expect(await picked('ask the plan')).toEqual([])
})

it('takes the words of a first line as the name of a note with no title', async () => {
  const ctx = await setup()
  await write(ctx, 'Later', 'We ask Mira about it')
  await write(ctx, null, '- [ ] Ask **Mira** about [the plan](https://example.com)')
  expect(await searched(ctx, 'ask mira about')).toEqual([
    ['Ask Mira about the plan', undefined],
    ['Later', 'We ask Mira about it'],
  ])
})
