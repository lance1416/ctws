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
    insert into relations (id, workspace_id, from_type, from_id, to_type, to_id, origin, note)
    values (${randomUUID()}, ${workspace}, 'task', ${task}, 'note', ${randomUUID()}, 'manual', 'Paint')`)
  await db.execute(sql`
    insert into deletions (id, workspace_id, object_type, object_id, title, deleted_at, until)
    values (${randomUUID()}, ${workspace}, 'task', ${randomUUID()}, 'Sweep', ${AT}, ${AT})`)
  return { user, workspace }
}

/** Every column that says who, with its table. */
const WHO: [table: string, column: string][] = [
  ['events', 'by_id'],
  ['deletions', 'by_id'],
  ['tasks', 'assigned_by_id'],
  ['tasks', 'completed_by_id'],
  ['relations', 'noted_by_id'],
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

describe('the migration for invitations and reset links', () => {
  async function upgraded() {
    const at = await migratedTo('0075_teams')
    cleanups.push(at.stop)
    return at
  }
  const addOwner = (db: Database, workspace: string, user: string) =>
    db.execute(sql`
      insert into workspace_members (workspace_id, user_id) values (${workspace}, ${user})`)
  const makeItATeam = (db: Database, workspace: string) =>
    db.execute(sql`
      update workspaces set kind = 'team', name = 'Flat', color = 'blue' where id = ${workspace}`)

  // Two owners of one private workspace would both have it as their home.
  it.each(['private', 'team'])('refuses a second owner of a %s workspace', async (kind) => {
    const { db, migrateRest } = await upgraded()
    await migrateRest()
    const [{ workspace }, { user }] = [await writeAsBefore(db), await writeAsBefore(db)]
    if (kind === 'team') await makeItATeam(db, workspace)

    const refused = { cause: { constraint: 'workspace_members_owner_key' } }
    await expect(addOwner(db, workspace, user)).rejects.toMatchObject(refused)
    await db.execute(sql`
      insert into workspace_members (workspace_id, user_id, role)
      values (${workspace}, ${user}, 'member')`)
    await expect(
      db.execute(
        sql`update workspace_members set role = 'owner' where workspace_id = ${workspace}`,
      ),
    ).rejects.toMatchObject(refused)
  })

  it('stops at a workspace that has two owners, names it, and changes nothing', async () => {
    const { db, migrateRest } = await upgraded()
    const [{ workspace }, { user }] = [await writeAsBefore(db), await writeAsBefore(db)]
    await addOwner(db, workspace, user)
    const state = async () => ({
      columns: await rowsOf(
        db,
        sql`select table_name, column_name from information_schema.columns
            where table_schema = 'public' order by 1, 2`,
      ),
      done: await rowsOf(db, sql`select hash from drizzle.__drizzle_migrations order by id`),
      members: await rowsOf(db, sql`select * from workspace_members order by joined_at, user_id`),
    })
    const before = await state()

    await expect(migrateRest()).rejects.toMatchObject({
      cause: {
        message: 'members: a workspace has more than one owner',
        detail: `workspaces, at most 20 shown: ${workspace}`,
      },
    })
    expect(await state()).toEqual(before)
  })

  it('lets only a team be deleted for a time', async () => {
    const { db, migrateRest } = await upgraded()
    await migrateRest()
    const { workspace } = await writeAsBefore(db)
    const close = () =>
      db.execute(sql`update workspaces set deleted_until = ${AT} where id = ${workspace}`)
    await expect(close()).rejects.toMatchObject({
      cause: { constraint: 'workspaces_deleted_check' },
    })
    await makeItATeam(db, workspace)
    await close()
  })

  it('lets a deleted thing be a team, and still no other kind', async () => {
    const { db, migrateRest } = await upgraded()
    await migrateRest()
    await writeAsBefore(db)
    await db.execute(sql`update deletions set object_type = 'team'`)
    await expect(db.execute(sql`update deletions set object_type = 'club'`)).rejects.toMatchObject({
      cause: { constraint: 'deletions_type_check' },
    })
  })

  it('ends a link with what it is for, and keeps it when who made it goes', async () => {
    const { db, migrateRest } = await upgraded()
    await migrateRest()
    const [team, admin, friend] = [
      await writeAsBefore(db),
      await writeAsBefore(db),
      await writeAsBefore(db),
    ]
    await db.execute(sql`
      insert into invitations
        (id, workspace_id, token_hash, made_by_id, created_at, expires_at, used_at, used_by_id)
      values (${randomUUID()}, ${team.workspace}, 'a', ${admin.user}, ${AT}, ${AT}, ${AT},
        ${admin.user})`)
    await db.execute(sql`
      insert into password_resets (token_hash, user_id, made_by_id, created_at, expires_at)
      values ('b', ${friend.user}, ${admin.user}, ${AT}, ${AT})`)
    const makers = async () => ({
      invitations: await rowsOf(db, sql`select made_by_id, used_by_id from invitations`),
      resets: await rowsOf(db, sql`select made_by_id from password_resets`),
    })

    await db.execute(sql`delete from users where id = ${admin.user}`)
    expect(await makers()).toEqual({
      invitations: [{ made_by_id: null, used_by_id: null }],
      resets: [{ made_by_id: null }],
    })
    await db.execute(sql`delete from workspaces where id = ${team.workspace}`)
    await db.execute(sql`delete from users where id = ${friend.user}`)
    expect(await makers()).toEqual({ invitations: [], resets: [] })
  })
})

describe('the migration for the things of a team', () => {
  /** A team of two, each with a task, a place in the meeting and a reminder on the same task. */
  async function teamOfTwo() {
    const at = await migratedTo('0077_task_next')
    cleanups.push(at.stop)
    const { db } = at
    const [team, other] = [await writeAsBefore(db), await writeAsBefore(db)]
    await at.migrateRest()
    const both = { stays: team.user, goes: other.user }
    await db.execute(sql`
      update workspaces set kind = 'team', name = 'Flat', color = 'blue'
      where id = ${team.workspace}`)
    await db.execute(sql`
      insert into workspace_members (workspace_id, user_id, role)
      values (${team.workspace}, ${both.goes}, 'member')`)
    const meeting = await row(
      db,
      sql`select id from meetings where workspace_id = ${team.workspace}`,
    )
    const project = await row(
      db,
      sql`select id from projects where workspace_id = ${team.workspace}`,
    )
    for (const [title, user] of Object.entries(both)) {
      await db.execute(sql`
        insert into tasks (id, workspace_id, project_id, title, status, rank,
          assignee_id, assigned_by_id, assignee_seen_at, completed_by_id)
        values (${randomUUID()}, ${team.workspace}, ${project!.id}, ${title}, 'done', 'a1',
          ${user}, ${user}, ${AT}, ${user})`)
      await db.execute(sql`
        insert into meeting_members (workspace_id, meeting_id, user_id)
        values (${team.workspace}, ${meeting!.id}, ${user})`)
      await db.execute(sql`
        insert into member_reminders
          (workspace_id, object_type, object_id, user_id, on_day, created_at)
        values (${team.workspace}, 'meeting', ${meeting!.id}, ${user}, '2026-12-29', ${AT})`)
    }
    return { db, ...both, team: team.workspace, other: other.workspace, meeting: meeting!.id }
  }

  it('takes a member who leaves out of what is his, and out of nothing else', async () => {
    const { db, team, stays, goes } = await teamOfTwo()
    const tasks = () =>
      rowsOf(db, sql`select * from tasks where workspace_id = ${team} order by title`)
    const before = await tasks()

    await db.execute(
      sql`delete from workspace_members where workspace_id = ${team} and user_id = ${goes}`,
    )
    expect(before.map((t) => t.assignee_id)).toEqual([null, goes, stays])
    expect(await tasks()).toEqual(
      before.map((t) => (t.title === 'goes' ? { ...t, assignee_id: null } : t)),
    )
    for (const table of ['meeting_members', 'member_reminders']) {
      const left = await rowsOf(db, sql`select user_id from ${sql.identifier(table)}`)
      expect(left, table).toEqual([{ user_id: stays }])
    }
  })

  it('names nobody who is not in the workspace', async () => {
    const { db, team, other, stays, meeting } = await teamOfTwo()
    await db.execute(sql`delete from workspace_members where workspace_id = ${team}`)
    const refused = (constraint: string) => ({ cause: { constraint } })
    await expect(
      db.execute(sql`update tasks set assignee_id = ${stays} where workspace_id = ${other}`),
    ).rejects.toMatchObject(refused('tasks_assignee_fk'))
    await expect(
      db.execute(sql`
        insert into meeting_members (workspace_id, meeting_id, user_id)
        values (${team}, ${meeting}, ${stays})`),
    ).rejects.toMatchObject(refused('meeting_members_member_fk'))
    await expect(
      db.execute(sql`
        insert into member_reminders
          (workspace_id, object_type, object_id, user_id, on_day, created_at)
        values (${team}, 'meeting', ${meeting}, ${stays}, '2026-12-29', ${AT})`),
    ).rejects.toMatchObject(refused('member_reminders_member_fk'))
  })

  it('has no member of a team in the meeting of another workspace', async () => {
    const { db, other, goes, meeting } = await teamOfTwo()
    // He is in both, but the meeting is not.
    await expect(
      db.execute(sql`
        update meeting_members set workspace_id = ${other}
        where meeting_id = ${meeting} and user_id = ${goes}`),
    ).rejects.toMatchObject({ cause: { constraint: 'meeting_members_meeting_fk' } })
  })

  it('gives what was there nobody', async () => {
    const { db, other } = await teamOfTwo()
    expect(
      await row(
        db,
        sql`select assignee_id, assigned_by_id, assignee_seen_at, completed_by_id
            from tasks where workspace_id = ${other}`,
      ),
    ).toEqual({
      assignee_id: null,
      assigned_by_id: null,
      assignee_seen_at: null,
      completed_by_id: null,
    })
    expect(
      await row(db, sql`select whole_team from meetings where workspace_id = ${other}`),
    ).toEqual({ whole_team: false })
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
