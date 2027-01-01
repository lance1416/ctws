import { randomUUID } from 'node:crypto'
import { type SQL, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { migratedTo } from '../helpers/db'
import { type Harness, secondUser, setupWith } from '../helpers/harness'
import { addMember, makeTeam, removeMember } from '../helpers/teams'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Database = Pick<Harness['db'], 'execute'>

const rowsOf = async (db: Database, query: SQL) => (await db.execute(query)).rows
/** The one row of a query; rows that are alike are one with `distinct`. */
async function row(db: Database, query: SQL) {
  const rows = await rowsOf(db, query)
  expect(rows).toHaveLength(1)
  return rows[0]
}

const AT = '2026-12-28T09:00:00Z'

/** An account with one of each thing that can say who, by the columns there were before teams. */
async function writeAsBefore(db: Database): Promise<{ user: string; workspace: string }> {
  const [user, workspace, project, task] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await db.execute(sql`
    insert into users (id, email, password_hash, timezone)
    values (${user}, ${`${user}@example.com`}, 'x', 'UTC')`)
  await db.execute(sql`insert into workspaces (id, moved_at) values (${workspace}, ${AT})`)
  await db.execute(sql`
    insert into workspace_members (workspace_id, user_id) values (${workspace}, ${user})`)
  await db.execute(sql`
    insert into projects (id, workspace_id, name, color, rank)
    values (${project}, ${workspace}, 'Flat', 'blue', 'a0')`)
  await db.execute(sql`
    insert into tasks (id, workspace_id, project_id, title, status, rank)
    values (${task}, ${workspace}, ${project}, 'Pack', 'todo', 'a0')`)
  await db.execute(sql`
    insert into notes (id, workspace_id, body) values (${randomUUID()}, ${workspace}, 'Tape')`)
  await db.execute(sql`
    insert into meetings
      (id, workspace_id, title, starts_local, time_zone, duration_minutes, first_starts_at)
    values (${randomUUID()}, ${workspace}, 'Viewing', '2026-12-29T09:00', 'UTC', 30, ${AT})`)
  await db.execute(sql`
    insert into events (id, workspace_id, object_type, object_id, type, payload, occurred_at)
    values (${randomUUID()}, ${workspace}, 'task', ${task}, 'created', '{}', ${AT})`)
  await db.execute(sql`
    insert into deletions (id, workspace_id, object_type, object_id, title, deleted_at, until)
    values (${randomUUID()}, ${workspace}, 'task', ${randomUUID()}, 'Sweep', ${AT}, ${AT})`)
  return { user, workspace }
}

/** Every column that says who, with its table. */
const WHO: [table: string, column: string][] = [
  ['events', 'by_id'],
  ['deletions', 'by_id'],
  ...['tasks', 'notes', 'meetings'].flatMap((table): [string, string][] => [
    [table, 'made_by_id'],
    [table, 'changed_by_id'],
  ]),
]

describe('the migration that lets a workspace be a team', () => {
  async function upgraded() {
    const at = await migratedTo('0074_reminder_parts')
    cleanups.push(at.stop)
    const before = await writeAsBefore(at.db)
    await at.migrateRest()
    return { db: at.db, before }
  }

  it('leaves what was there private, and the version before can still write', async () => {
    const { db } = await upgraded()
    await writeAsBefore(db)

    expect(await rowsOf(db, sql`select kind, name, color from workspaces`)).toEqual([
      { kind: 'private', name: null, color: null },
      { kind: 'private', name: null, color: null },
    ])
    expect(await rowsOf(db, sql`select role from workspace_members`)).toEqual([
      { role: 'owner' },
      { role: 'owner' },
    ])
    for (const [table, column] of WHO) {
      const rows = await rowsOf(db, sql.raw(`select ${column} as who from ${table}`))
      expect(rows, `${table}.${column}`).toEqual([{ who: null }, { who: null }])
    }
  })

  it.each([
    ['a team without a name and a colour', sql`kind = 'team'`, 'workspaces_team_named'],
    ['a team without a colour', sql`kind = 'team', name = 'Flat'`, 'workspaces_team_named'],
    ['a team without a name', sql`kind = 'team', color = 'blue'`, 'workspaces_team_named'],
    ['a private one with a name', sql`name = 'Flat'`, 'workspaces_team_named'],
    ['a private one with a colour', sql`color = 'blue'`, 'workspaces_team_named'],
    [
      'a colour that no project has',
      sql`kind = 'team', name = 'Flat', color = 'beige'`,
      'workspaces_color_check',
    ],
    ['another kind', sql`kind = 'club'`, 'workspaces_kind_check'],
  ])('refuses %s', async (_what, set, constraint) => {
    const { db } = await upgraded()
    await expect(db.execute(sql`update workspaces set ${set}`)).rejects.toMatchObject({
      cause: { constraint },
    })
  })

  it('refuses a role that no member has', async () => {
    const { db } = await upgraded()
    await expect(
      db.execute(sql`update workspace_members set role = 'admin'`),
    ).rejects.toMatchObject({ cause: { constraint: 'workspace_members_role_check' } })
  })

  it('keeps what a person wrote when the account goes, without the name', async () => {
    const { db, before } = await upgraded()
    const other = await writeAsBefore(db)
    for (const [table, column] of WHO) {
      await db.execute(
        sql`update ${sql.raw(table)} set ${sql.raw(column)} = ${other.user}
            where workspace_id = ${before.workspace}`,
      )
    }
    await db.execute(sql`delete from users where id = ${other.user}`)
    for (const [table, column] of WHO) {
      const left = await row(
        db,
        sql`select ${sql.raw(column)} as who from ${sql.raw(table)}
            where workspace_id = ${before.workspace}`,
      )
      expect(left, `${table}.${column}`).toEqual({ who: null })
    }
  })
})

describe('a team made for a test', () => {
  it('has a name, a colour, an inbox and its members', async () => {
    const owner = await setupWith(cleanups)
    const member = await secondUser(owner)
    const team = await makeTeam(owner, owner, 'Flat')
    await addMember(owner, team, member)

    const members = sql`
      select u.email, m.role from workspace_members m join users u on u.id = m.user_id
      where m.workspace_id = ${team} order by m.role desc`
    expect(
      await row(
        owner.db,
        sql`select kind, name, color is not null as colored, moved_at is not null as moved
            from workspaces where id = ${team}`,
      ),
    ).toEqual({ kind: 'team', name: 'Flat', colored: true, moved: true })
    expect(
      await row(owner.db, sql`select name, is_inbox from projects where workspace_id = ${team}`),
    ).toEqual({ name: 'Inbox', is_inbox: true })
    expect(await rowsOf(owner.db, members)).toEqual([
      { email: 'p@example.com', role: 'owner' },
      { email: 'other@example.com', role: 'member' },
    ])

    await removeMember(owner, team, member)
    expect(await rowsOf(owner.db, members)).toEqual([{ email: 'p@example.com', role: 'owner' }])
  })
})
