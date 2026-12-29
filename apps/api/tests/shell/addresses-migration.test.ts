import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { migratedTo } from '../helpers/db'

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

const HOST = 'http://localhost:3302'

describe('the migration that connects addresses saved as resources', () => {
  it('makes one connection for two things, and leaves every resource', async () => {
    const at = await migratedTo('0067_file_latin_letters')
    stops.push(at.stop)
    const { db } = at
    const [ws, other] = [randomUUID(), randomUUID()]
    for (const id of [ws, other]) await db.execute(sql`insert into workspaces (id) values (${id})`)

    const organisation = async (name: string, workspace = ws) => {
      const id = randomUUID()
      await db.execute(sql`
        insert into organisations (id, workspace_id, name) values (${id}, ${workspace}, ${name})`)
      return id
    }
    const person = async (name: string, deleted = false) => {
      const id = randomUUID()
      await db.execute(sql`
        insert into people (id, workspace_id, name, given_name, sort_key, deleted_at)
        values (${id}, ${ws}, ${name}, ${name}, 'A', ${deleted ? '2026-06-01T00:00:00Z' : null})`)
      return id
    }
    const project = randomUUID()
    await db.execute(sql`
      insert into projects (id, workspace_id, name, color, rank)
      values (${project}, ${ws}, 'Atlas', 'blue', 'a0')`)
    const task = randomUUID()
    await db.execute(sql`
      insert into tasks (id, workspace_id, project_id, title, status, rank)
      values (${task}, ${ws}, ${project}, 'Draft', 'backlog', 'a0')`)
    const acme = await organisation('Acme')
    const globex = await organisation('Globex')
    const theirs = await organisation('Theirs', other)
    const sam = await person('Sam')
    const gone = await person('Gone', true)

    let day = 0
    const save = async (
      [type, id]: [string, string],
      url: string,
      more: { name?: string; pinned?: number } = {},
    ) => {
      day += 1
      await db.execute(sql`
        insert into resources (id, workspace_id, owner_type, owner_id, url, name, rank, pinned_rank, created_at)
        values (${randomUUID()}, ${ws}, ${type}, ${id}, ${url}, ${more.name ?? null}, ${`a${day}`},
          ${more.pinned ?? null}, ${`2026-01-0${day}T00:00:00Z`})`)
    }
    // Twice on one, and back from the other: one connection, with what the oldest said.
    await save(['organisation', acme], `${HOST}/people/${sam}`, { name: 'Our contact' })
    await save(['organisation', acme], `https://ctws.example.com/people/${sam}/`)
    await save(['person', sam], `${HOST}/organisations/${acme}`, { name: 'Employer' })
    // Beside a project, a task is what the address is of; its own title says no more.
    await save(['organisation', globex], `${HOST}/projects/${project}?task=${task}`, {
      name: 'Draft',
    })
    // Connected by hand already, from the other end.
    await db.execute(sql`
      insert into relations (id, workspace_id, from_type, from_id, to_type, to_id, origin, note, created_at)
      values (${randomUUID()}, ${ws}, 'person', ${sam}, 'organisation', ${globex}, 'manual', 'kept',
        '2025-12-01T00:00:00Z')`)
    await save(['organisation', globex], `${HOST}/people/${sam}`, { name: 'Lost' })
    // None of these.
    await save(['project', project], `${HOST}/organisations/${acme}`, { pinned: 1 })
    day = 0
    for (const url of [
      `${HOST}/organisations/${acme}`,
      `${HOST}/organisations/${theirs}`,
      `${HOST}/people/${gone}`,
      `${HOST}/people/${randomUUID()}`,
      `${HOST}/people/not-an-id-at-all`,
      `${HOST}/people/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz`,
      `${HOST}/projects/${project}?task=${randomUUID()}`,
      `${HOST}/projects/${project}?inspect=x`,
      'https://example.com/a',
    ])
      await save(['organisation', acme], url)

    const all = async () => (await db.execute(sql`select * from resources order by id`)).rows
    const before = await all()
    await at.migrateRest()
    expect(await all()).toEqual(before)

    const { rows } = await db.execute(sql`
      select from_type, from_id, to_type, to_id, origin, note, created_at::date::text as day
      from relations where workspace_id = ${ws} order by created_at`)
    expect(rows).toEqual([
      {
        from_type: 'person',
        from_id: sam,
        to_type: 'organisation',
        to_id: globex,
        origin: 'manual',
        note: 'kept',
        day: '2025-12-01',
      },
      {
        from_type: 'organisation',
        from_id: acme,
        to_type: 'person',
        to_id: sam,
        origin: 'manual',
        note: 'Our contact',
        day: '2026-01-01',
      },
      {
        from_type: 'organisation',
        from_id: globex,
        to_type: 'task',
        to_id: task,
        origin: 'manual',
        note: null,
        day: '2026-01-04',
      },
    ])
  })
})
