import { afterEach, describe, expect, it } from 'vitest'
import { createPerson, createProject, createTask } from '../helpers/builders'
import { secondUser, setupWith, type Harness } from '../helpers/harness'

/**
 * "Mentioned without @": where a person, project or organisation is named in notes, task notes
 * and messages without a mention, turned into one with "Link" or let be with "Not this one".
 */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const setup = () => setupWith(cleanups, 'me@example.com')

const call = (ctx: Harness, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })

const note = async (ctx: Harness, body: string) =>
  (await call(ctx, 'POST', '/notes', { body })).json().id as string

const unlinked = async (ctx: Harness, type: string, id: string) =>
  (await call(ctx, 'GET', `/unlinked/${type}/${id}`)).json()

describe('a person named without @', () => {
  it('is listed, let be and linked in a sentence longer than the answer can hold', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const long = (filler: string) => `${filler.repeat(600)} Lena Fischer ${filler.repeat(600)}`
    // One in Latin words, one in Chinese, whose sentence is three bytes a character.
    const chinese = '很长的话很长的'
    const [first, second] = [await note(ctx, long('word ')), await note(ctx, long(chinese))]

    const found = await unlinked(ctx, 'person', lena.id)
    expect(found.total, JSON.stringify(found).slice(0, 300)).toBe(2)
    for (const item of found.items) {
      expect(item.excerpt.slice(item.start, item.end)).toBe('Lena Fischer')
      const { source, ...place } = item
      const at = { source: { type: source.type, id: source.id }, ...place }
      const action = source.id === second ? 'dismiss' : 'link'
      const res = await call(ctx, 'POST', `/unlinked/person/${lena.id}/${action}`, at)
      expect(res.statusCode, res.body).toBe(204)
    }
    expect(await unlinked(ctx, 'person', lena.id)).toEqual({ items: [], total: 0 })
    expect((await call(ctx, 'GET', `/notes/${first}`)).json().body).toContain('[@Lena Fischer](')
  })

  it('is found in a note, turned into a mention by Link, and then listed no more', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const id = await note(ctx, 'Lunch with Lena Fischer next week. Then the gym.')
    const found = await unlinked(ctx, 'person', lena.id)
    expect(found).toEqual({
      items: [
        {
          source: expect.objectContaining({ type: 'note', id }),
          excerpt: 'Lunch with Lena Fischer next week.',
          start: 11,
          end: 23,
        },
      ],
      total: 1,
    })
    const { source, ...place } = found.items[0]
    const link = await call(ctx, 'POST', `/unlinked/person/${lena.id}/link`, {
      source: { type: source.type, id: source.id },
      ...place,
    })
    expect(link.statusCode, link.body).toBe(204)
    expect((await call(ctx, 'GET', `/notes/${id}`)).json().body).toBe(
      `Lunch with [@Lena Fischer](ctws://person/${lena.id}) next week. Then the gym.`,
    )
    expect(await unlinked(ctx, 'person', lena.id)).toEqual({ items: [], total: 0 })
    // And it is a mention now: her page has the sentence.
    const related = await call(ctx, 'GET', `/relations?type=person&id=${lena.id}`)
    expect(related.body).toContain(id)
  })

  it('is plain words again after Unlink, unless the text moved on', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const body = 'Lunch with Lena Fischer next week. Then the gym.'
    const id = await note(ctx, body)
    const { source, ...place } = (await unlinked(ctx, 'person', lena.id)).items[0]
    const at = { source: { type: source.type, id: source.id }, ...place }
    const post = (action: string) => call(ctx, 'POST', `/unlinked/person/${lena.id}/${action}`, at)

    expect((await post('unlink')).statusCode).toBe(409)
    expect((await post('link')).statusCode).toBe(204)
    const undone = await post('unlink')
    expect(undone.statusCode, undone.body).toBe(204)
    expect((await call(ctx, 'GET', `/notes/${id}`)).json().body).toBe(body)
    const related = await call(ctx, 'GET', `/relations?type=person&id=${lena.id}`)
    expect(related.body).not.toContain(id)
    expect((await unlinked(ctx, 'person', lena.id)).total).toBe(1)
  })

  it('gives the first twenty places, and all of them when asked', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    for (let i = 0; i < 21; i += 1) await note(ctx, `Call ${i} with Lena Fischer.`)
    const first = await unlinked(ctx, 'person', lena.id)
    expect([first.items.length, first.total]).toEqual([20, 21])
    const all = (await call(ctx, 'GET', `/unlinked/person/${lena.id}?all=true`)).json()
    expect([all.items.length, all.total]).toEqual([21, 21])
  })

  it('gives the newest thing first, and the same first ones when one of them is written in', async () => {
    const at = new Date('2026-03-02T09:00:00Z').getTime()
    let made = 0
    const ctx = await setupWith(cleanups, 'me@example.com', {
      // Each request a second after the one before.
      clock: () => new Date(at + made * 1000),
    })
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const p = await createProject(ctx, 'Home')
    const ids: string[] = []
    for (let i = 0; i < 24; i += 1) {
      made += 1
      const text = `Call ${i} with Lena Fischer.\n\nAnd ${i} without Lena Fischer.`
      const id =
        i % 2 ? await note(ctx, text) : await createTask(ctx, p, 'T', undefined, { notes: text })
      ids.unshift(id)
    }
    const seen = async () =>
      (await unlinked(ctx, 'person', lena.id)).items.map(
        (i: { source: { id: string }; excerpt: string }) => `${i.source.id} ${i.excerpt}`,
      )
    const expected = ids.flatMap((id, n) => [
      `${id} Call ${23 - n} with Lena Fischer.`,
      `${id} And ${23 - n} without Lena Fischer.`,
    ])
    expect(await seen()).toEqual(expected.slice(0, 20))

    // An edit is no reason for a place to go elsewhere, and in the table the row does move.
    made += 1
    for (const url of [`/tasks/${ids[1]}`, `/tasks/${ids[23]}`, `/notes/${ids[22]}`]) {
      const edited = await call(ctx, 'PATCH', url, { title: 'Changed' })
      expect(edited.statusCode, edited.body).toBe(200)
    }
    expect(await seen()).toEqual(expected.slice(0, 20))
  })

  it('is found by her other names too, in task notes and in messages', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, {
      name: 'Lena Fischer',
      aliases: [{ name: 'Leni' }],
    })
    const p = await createProject(ctx, 'Home')
    const task = await createTask(ctx, p, 'Plan', undefined, { notes: 'Ask Leni about dates.' })
    await call(ctx, 'POST', '/communication', {
      direction: 'sent',
      channel: 'email',
      parties: [{ type: 'person', id: lena.id, role: 'to' }],
      body: 'Forwarded to lena fischer as well.',
    })
    const { items } = await unlinked(ctx, 'person', lena.id)
    expect(items.map((i: { source: { type: string } }) => i.source.type).sort()).toEqual([
      'communication',
      'task',
    ])
    expect(items.find((i: { source: { id: string } }) => i.source.id === task)).toMatchObject({
      excerpt: 'Ask Leni about dates.',
    })
  })

  it('is not found where the sentence mentions her already', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    await note(ctx, `[@Lena Fischer](ctws://person/${lena.id}) and Lena Fischer again.`)
    expect(await unlinked(ctx, 'person', lena.id)).toEqual({ items: [], total: 0 })
  })

  it('is not looked for when the name is too short', async () => {
    const ctx = await setup()
    const al = await createPerson(ctx, { name: 'Al' })
    await note(ctx, 'Al came by.')
    expect(await unlinked(ctx, 'person', al.id)).toEqual({ items: [], total: 0 })
  })
})

describe('a project named without @', () => {
  it('is let be with Not this one, and stays so', async () => {
    const ctx = await setup()
    const atlas = await createProject(ctx, 'Atlas')
    await note(ctx, 'Bought a new atlas of the world.')
    const { items } = await unlinked(ctx, 'project', atlas)
    expect(items).toHaveLength(1)
    const { source, ...place } = items[0]
    const res = await call(ctx, 'POST', `/unlinked/project/${atlas}/dismiss`, {
      source: { type: source.type, id: source.id },
      ...place,
    })
    expect(res.statusCode).toBe(204)
    expect(await unlinked(ctx, 'project', atlas)).toEqual({ items: [], total: 0 })
  })
})

describe('Link on a place that moved', () => {
  it('is refused, and the text is left as it is', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const id = await note(ctx, 'Lunch with Lena Fischer next week.')
    const res = await call(ctx, 'POST', `/unlinked/person/${lena.id}/link`, {
      source: { type: 'note', id },
      excerpt: 'Dinner with Lena Fischer next week.',
      start: 12,
      end: 24,
    })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ type: 'urn:ctws:problem:unlinked-place-moved' })
    expect((await call(ctx, 'GET', `/notes/${id}`)).json().body).toBe(
      'Lunch with Lena Fischer next week.',
    )
  })
})

describe('another workspace', () => {
  it('neither finds nor links what it does not see', async () => {
    const ctx = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    await note(ctx, 'Lunch with Lena Fischer.')
    const other = await secondUser(ctx)
    expect((await call(other, 'GET', `/unlinked/person/${lena.id}`)).statusCode).toBe(404)
    const theirs = await createPerson(other, { name: 'Lena Fischer' })
    expect(await unlinked(other, 'person', theirs.id)).toEqual({ items: [], total: 0 })
  })
})
