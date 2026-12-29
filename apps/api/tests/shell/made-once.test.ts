import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { appWithUser, type Harness, secondUser } from '../helpers/harness'
import { createPerson, createProject, createTask } from '../helpers/builders'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

async function setup(): Promise<Harness> {
  const ctx = await appWithUser()
  cleanups.push(ctx.stop)
  return ctx
}

const post = async (ctx: Harness, url: string, payload: object) => {
  const res = await ctx.app.inject({
    method: 'POST',
    url: `/api/v1${url}`,
    headers: ctx.authed,
    payload,
  })
  return { status: res.statusCode, body: res.json() as Record<string, unknown> }
}

/** Everything a page makes with an id of its own: how, and the tables a create writes to. */
const KINDS: {
  kind: string
  url: string
  body: (ctx: Harness) => Promise<object>
  tables: string[]
}[] = [
  {
    kind: 'person',
    url: '/people',
    body: async (ctx) => ({
      givenName: 'Ying',
      aliases: [{ name: 'Yingying' }],
      channels: [{ kind: 'email', value: 'ying@example.com' }],
      projectIds: [await createProject(ctx)],
    }),
    tables: ['people', 'person_aliases', 'person_channels', 'person_projects', 'events'],
  },
  {
    kind: 'organisation',
    url: '/organisations',
    body: async () => ({ name: 'Alpha' }),
    tables: ['organisations', 'events'],
  },
  {
    kind: 'project',
    url: '/projects',
    body: async () => ({ name: 'Alpha' }),
    tables: ['projects', 'events'],
  },
  {
    kind: 'task',
    url: '/tasks',
    body: async (ctx) => {
      const projectId = await createProject(ctx)
      const parentId = await createTask(ctx, projectId, 'Parent')
      const person = await createPerson(ctx, { givenName: 'Ying' })
      return { projectId, parentId, title: 'Once', notes: `Ask [Ying](/people/${person.id})` }
    },
    tables: ['tasks', 'relations', 'events'],
  },
  {
    kind: 'reading',
    url: '/reading',
    body: async () => ({ kind: 'book', title: 'Alpha' }),
    tables: ['reading_items', 'events'],
  },
  {
    kind: 'meeting',
    url: '/meetings',
    body: async (ctx) => ({
      title: 'Alpha',
      startsLocal: '2027-03-04T18:00',
      timeZone: 'Europe/London',
      durationMinutes: 60,
      attendeeIds: [(await createPerson(ctx, { givenName: 'Ying' })).id],
    }),
    tables: ['meetings', 'meeting_attendees', 'events'],
  },
  {
    kind: 'message',
    url: '/communication',
    body: async (ctx) => ({
      direction: 'sent',
      channel: 'call',
      parties: [{ type: 'person', id: (await createPerson(ctx, { givenName: 'Ying' })).id }],
      subject: 'Alpha',
    }),
    tables: ['communications', 'communication_threads', 'communication_parties', 'events'],
  },
]

const remove = async (ctx: Harness, url: string, id: string) => {
  const res = await ctx.app.inject({
    method: 'DELETE',
    url: `/api/v1${url}/${id}`,
    headers: ctx.authed,
  })
  expect(res.statusCode).toBeLessThan(300)
}

describe('a create the page named the thing of', () => {
  it.each(KINDS)('$kind: sent again, it answers with the one there', async (k) => {
    const ctx = await setup()
    const body = { ...(await k.body(ctx)), id: randomUUID() }
    const rows = async () => {
      const all: Record<string, unknown> = {}
      for (const table of k.tables) {
        const read = await ctx.db.execute(sql.raw(`select count(*)::int as n from ${table}`))
        all[table] = read.rows[0]!.n
      }
      return all
    }
    const [first, twin] = await Promise.all([post(ctx, k.url, body), post(ctx, k.url, body)])
    expect(first.status).toBe(201)
    expect(first.body.meetingId ?? first.body.id).toBe(body.id)
    expect(twin.body).toEqual(first.body)
    const once = await rows()

    expect((await post(ctx, k.url, body)).body).toEqual(first.body)
    expect(await rows()).toEqual(once)
  })

  it.each(KINDS)('$kind: deleted since, or of another account, it is not found', async (k) => {
    const ctx = await setup()
    const mine = { ...(await k.body(ctx)), id: randomUUID() }
    await post(ctx, k.url, mine)
    const other = await secondUser(ctx)
    const theirs = await k.body(other)

    const foreign = await post(other, k.url, { ...theirs, id: mine.id })
    await remove(ctx, k.url, mine.id)
    const deleted = await post(ctx, k.url, mine)

    expect(foreign.status).toBe(404)
    expect(foreign.body).toEqual(deleted.body)
    expect(JSON.stringify(foreign.body)).not.toMatch(/Ying|Alpha|Once/)
  })

  it('a reply sent again answers the message once', async () => {
    const ctx = await setup()
    const message = KINDS.find((k) => k.kind === 'message')!
    const asked = await post(ctx, message.url, await message.body(ctx))
    const reply = { id: randomUUID(), body: 'Yes' }
    const first = await post(ctx, `/communication/${asked.body.id}/reply`, reply)
    expect(first.status).toBe(201)
    expect((await post(ctx, `/communication/${asked.body.id}/reply`, reply)).body).toEqual(
      first.body,
    )
    const read = await ctx.db.execute(sql`
      select (select count(*) from communications)::int as messages,
        (select count(*) from events where type = 'replied')::int as replied`)
    expect(read.rows[0]).toEqual({ messages: 2, replied: 1 })
  })
})
