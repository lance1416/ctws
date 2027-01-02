import { randomUUID } from 'node:crypto'
import {
  href,
  type ProjectColor,
  TEAM_REFUSALS,
  type TeamMember,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { workspaces } from '../../src/shell/auth/tables'
import {
  createTeam,
  endMembership,
  join,
  membersOf as listMembers,
} from '../../src/shell/teams/service'
import { ASKS, ENDPOINTS, idsOfNothing, type Name } from '../helpers/asks'
import { ok, send } from '../helpers/deletions'
import { appWithUser, expectBlockedWhile, type Harness, secondUser } from '../helpers/harness'
import { inTeam, wrongHomes } from '../helpers/teams'

const HOUR = 3_600_000
const START = new Date('2026-10-22T09:00:00Z')
const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
const { notAMember, teamOnly, ownerOnly, ownerStays, yourNameFirst } = TEAM_REFUSALS

let now: Date
/** The admin, and two accounts more; none has a name. */
let a: Harness
let b: Harness
let c: Harness

beforeEach(async () => {
  now = START
  a = await appWithUser('ada.north@example.com', {
    clock: () => now,
    timezone: 'Europe/London',
    env: { teams: true },
  })
  b = await secondUser(a, 'quill77@example.com', 'Asia/Shanghai')
  c = await secondUser(a, 'c@example.com')
  now = new Date(START.getTime() + 2 * HOUR)
})
afterEach(async () => {
  try {
    expect(await wrongHomes(a)).toEqual([])
  } finally {
    await a.stop()
  }
})

type Me = {
  id: UserId
  name: string | null
  workspaceId: WorkspaceId
  teams: { id: WorkspaceId; name: string; color: ProjectColor; role: string }[]
  teamsOffered: boolean
}
const meOf = (who: Harness) => ok<Me>(who, 'GET', '/auth/me')
const idOf = async (who: Harness) => (await meOf(who)).id
const nameIt = (who: Harness, givenName: string, familyName: string | null = null) =>
  ok(who, 'PATCH', '/auth/me', { givenName, familyName })

const BODY = { name: 'Marsh Lane', color: 'teal' } as const
/** The team of A, who is Ada then. */
const teamOfA = async () =>
  (await ok<{ id: WorkspaceId }>(a, 'POST', '/teams', { ...BODY, yourName: 'Ada North' })).id
const joins = async (who: Harness, team: WorkspaceId, name = 'Bo') => {
  await nameIt(who, name)
  const id = await idOf(who)
  await a.db.transaction((tx) => join(tx, team, id, now))
  return id
}
const answerOf = async (
  who: Harness,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  body = {},
) => {
  const res = await send(who, method, url, method === 'POST' ? body : undefined)
  const type = res.statusCode < 400 ? undefined : (res.json() as { type: string }).type
  return { status: res.statusCode, ...(type && { type }) }
}
const leave = async (who: Harness, team: WorkspaceId) => {
  const res = await send(inTeam(who, team), 'POST', '/teams/this/leave')
  return { status: res.statusCode, ...(res.body && { type: res.json().type as string }) }
}
const removal = (team: WorkspaceId, id: UserId) =>
  answerOf(inTeam(a, team), 'DELETE', `/teams/this/members/${id}`)
const membersOf = async (team: WorkspaceId) => {
  const { rows } = await a.db.execute<{ user_id: string; role: string }>(sql`
    select user_id, role from workspace_members where workspace_id = ${team} order by role desc`)
  return rows.map((r) => [r.user_id, r.role])
}
const countOf = async (table: 'workspaces' | 'workspace_members' | 'projects') => {
  const { rows } = await a.db.execute(sql`select count(*)::int as n from ${sql.identifier(table)}`)
  return rows[0]!.n as number
}

describe('a team', () => {
  it('is made with an Inbox, and me names it', async () => {
    expect(await meOf(a)).toMatchObject({ teams: [], teamsOffered: true })
    const made = await ok(a, 'POST', '/teams', { ...BODY, yourName: 'Ada North' })
    expect(made).toEqual({ id: made.id, ...BODY, role: 'owner' })
    expect(await meOf(a)).toMatchObject({ teams: [made], name: 'Ada North' })

    const { projects } = await ok(inTeam(a, made.id), 'GET', '/projects')
    expect(projects).toMatchObject([{ name: 'Inbox', isInbox: true, workspaceId: made.id }])
    // Without it the next start would take the team for one from before the redesign.
    const [row] = await a.db.select().from(workspaces).where(eq(workspaces.id, made.id))
    expect(row).toMatchObject({ kind: 'team', movedAt: now, createdAt: now, deletedUntil: null })
  })

  it('is made once under the id that its page gave it, however often it is sent', async () => {
    const body = { ...BODY, id: randomUUID(), yourName: 'Ada North' }
    const press = () => send(a, 'POST', '/teams', body)
    const [first, twin] = await Promise.all([press(), press()])
    expect([first.statusCode, twin.statusCode]).toEqual([201, 201])
    expect(first.json()).toEqual({ id: body.id, ...BODY, role: 'owner' })
    expect(twin.json()).toEqual(first.json())
    const counts = async () =>
      Promise.all((['workspaces', 'workspace_members', 'projects'] as const).map(countOf))
    const once = await counts()

    await ok(inTeam(a, body.id as WorkspaceId), 'PATCH', '/teams/this', { name: 'Mill Road' })
    // As it is now, not as it was asked for.
    expect((await press()).json()).toEqual({ ...first.json(), name: 'Mill Road' })
    expect(await counts()).toEqual(once)
  })

  it('says nothing of an id that is not that of an open team of who asks', async () => {
    const theirs = await teamOfA()
    const closed = await teamOfA()
    await joins(b, theirs)
    await a.db.execute(sql`update users set role = 'admin' where id = ${await idOf(b)}`)
    const own = await ok<{ id: WorkspaceId }>(b, 'POST', '/teams', BODY)
    await ok(inTeam(b, own.id), 'POST', '/teams/this/remove', { name: BODY.name })
    await ok(inTeam(a, closed), 'POST', '/teams/this/remove', { name: BODY.name })
    const teams = await countOf('workspaces')
    const [homeOfA, homeOfB] = [(await meOf(a)).workspaceId, (await meOf(b)).workspaceId]

    const said = []
    for (const id of [theirs, closed, own.id, homeOfA, homeOfB]) {
      const res = await send(b, 'POST', '/teams', { ...BODY, id })
      said.push([res.statusCode, res.json()])
    }
    expect(said[0]![0]).toBe(404)
    for (const each of said) expect(each).toEqual(said[0])
    expect(JSON.stringify(said)).not.toMatch(/Marsh|Ada/)
    expect(await countOf('workspaces')).toBe(teams)
    expect((await meOf(a)).teams.map((t) => t.id)).toEqual([theirs])
  })

  it('is renamed by its owner, or given another colour', async () => {
    const team = await teamOfA()
    await joins(b, team)
    const change = (body: object) => ok(inTeam(a, team), 'PATCH', '/teams/this', body)
    expect(await change({ name: ' Mill Road ' })).toEqual({
      id: team,
      name: 'Mill Road',
      color: 'teal',
      role: 'owner',
    })
    await change({ color: 'red' })
    const renamed = { id: team, name: 'Mill Road', color: 'red' }
    expect((await meOf(b)).teams).toEqual([{ ...renamed, role: 'member' }])
  })

  it('is named by me in the order in which the person joined', async () => {
    const first = await teamOfA()
    now = new Date(now.getTime() + HOUR)
    const second = (await ok(a, 'POST', '/teams', { name: 'Another', color: 'red' })).id
    now = new Date(now.getTime() + HOUR)
    await joins(b, second)
    now = new Date(now.getTime() + HOUR)
    await joins(b, first)
    const teamsOf = async (who: Harness) => (await meOf(who)).teams.map((t) => [t.id, t.role])
    expect(await teamsOf(a)).toEqual([
      [first, 'owner'],
      [second, 'owner'],
    ])
    expect(await teamsOf(b)).toEqual([
      [second, 'member'],
      [first, 'member'],
    ])
    expect(await teamsOf(c)).toEqual([])
  })

  it('is made by the admin only', async () => {
    expect(await meOf(b)).toMatchObject({ teamsOffered: false })
    const before = await countOf('workspaces')
    expect(await answerOf(b, 'POST', '/teams', { ...BODY, yourName: 'Bo' })).toEqual({
      status: 403,
      type: 'urn:ctws:problem:admin-required',
    })
    expect([await countOf('workspaces'), (await meOf(b)).name]).toEqual([before, null])
  })

  it('cannot be made, and me names none, while TEAMS is off', async () => {
    await teamOfA()
    a.env.teams = false
    expect(await answerOf(a, 'POST', '/teams', BODY)).toEqual({
      status: 403,
      type: TEAM_REFUSALS.teamsOff,
    })
    expect(await meOf(a)).toMatchObject({ teams: [], teamsOffered: false })
  })

  it('is closed while TEAMS is off, and is as it was when it is on again', async () => {
    const team = await teamOfA()
    await joins(b, team)
    const seen = async () => [
      await ok(inTeam(a, team), 'GET', '/projects'),
      await ok(inTeam(b, team), 'GET', '/teams/this/members'),
      await meOf(b),
    ]
    const before = await seen()

    a.env.teams = false
    const never = '00000000-0000-7000-8000-000000000000' as WorkspaceId
    for (const who of [a, b]) {
      const closed = await send(inTeam(who, team), 'GET', '/projects')
      const none = await send(inTeam(who, never), 'GET', '/projects')
      expect([closed.statusCode, closed.json()]).toEqual([403, none.json()])
      expect(closed.json().type).toBe(TEAM_REFUSALS.notAMember)
      await ok(who, 'GET', '/projects')
    }
    expect(await leave(b, team)).toEqual({ status: 403, type: TEAM_REFUSALS.notAMember })

    a.env.teams = true
    expect(await seen()).toEqual(before)
  })
})

describe('what is for some only', () => {
  const names = Object.keys(ASKS) as Name[]
  /** What each of these endpoints answers to a question that its schemas take. */
  async function typesOf(who: Harness, asked: Name[]) {
    const nothing = idsOfNothing('nothing')
    const found = []
    for (const name of asked) {
      const { method, path } = ENDPOINTS[name]
      const { params, query, body } = ASKS[name](nothing, nothing)[0]!
      const res = await send(who, method, href({ path }, params, query), body as object)
      found.push([name, res.statusCode, res.body && res.json().type])
    }
    return found
  }

  it('is refused to a member when it is for the owner', async () => {
    const team = await teamOfA()
    await joins(b, team)
    const ofOwner = names.filter((name) => ENDPOINTS[name].owner)
    expect(ofOwner).not.toEqual([])
    expect(await typesOf(inTeam(b, team), ofOwner)).toEqual(
      ofOwner.map((name) => [name, 403, ownerOnly]),
    )
    expect((await typesOf(inTeam(a, team), ofOwner)).map(([, , type]) => type)).not.toContain(
      ownerOnly,
    )
  })

  it('is refused in a private workspace when it is for a team', async () => {
    const { workspaceId } = await meOf(a)
    const ofTeam = names.filter((name) => ENDPOINTS[name].space === 'team')
    expect(ofTeam).not.toEqual([])
    for (const who of [a, inTeam(a, workspaceId)]) {
      expect(await typesOf(who, ofTeam)).toEqual(ofTeam.map((name) => [name, 403, teamOnly]))
    }
  })

  it('is open to everyone in their private workspace when it is for an owner', async () => {
    const { workspaceId } = await meOf(b)
    for (const who of [b, inTeam(b, workspaceId)]) {
      const url = '/deletions?upTo=2027-01-01T00:00:00Z&count=0'
      expect(await ok(who, 'DELETE', url)).toEqual({ count: 0 })
    }
  })
})

describe('the members', () => {
  it('see names and time zones, and no e-mail', async () => {
    const team = await teamOfA()
    now = new Date(now.getTime() + HOUR)
    await joins(b, team, 'Bo')
    await ok(b, 'PATCH', '/auth/me', { username: 'quibble' })
    // Before the owner did, by a clock that was set back.
    now = new Date(START.getTime() + HOUR)
    await joins(c, team, 'Cy')

    const expected = [
      { name: 'Ada North', role: 'owner', timezone: 'Europe/London', at: 2 },
      { name: 'Cy', role: 'member', timezone: 'UTC', at: 1 },
      { name: 'Bo', role: 'member', timezone: 'Asia/Shanghai', at: 3 },
    ]
    const ids = [await idOf(a), await idOf(c), await idOf(b)]
    for (const who of [a, b]) {
      const res = await send(inTeam(who, team), 'GET', '/teams/this/members')
      expect(res.json() as TeamMember[]).toEqual(
        expected.map(({ at, ...rest }, n) => ({
          ...rest,
          id: ids[n],
          avatarId: null,
          joinedAt: new Date(START.getTime() + at * HOUR).toISOString(),
        })),
      )
      expect(res.body).not.toMatch(/quibble|quill77|ada\.north|example/)
    }
  })

  it('are not listed when one has no name, and the log says who', async () => {
    const team = await teamOfA()
    const id = await joins(b, team)
    await a.db.execute(
      sql`update users set given_name = null, family_name = null where id = ${id}::uuid`,
    )
    await expect(listMembers(a.db, team)).rejects.toThrow(id)
    const res = await send(inTeam(a, team), 'GET', '/teams/this/members')
    expect(res.statusCode).toBe(500)
    expect(res.body).not.toContain(id)
  })

  it('are out at the next request after they were removed', async () => {
    const team = await teamOfA()
    const id = await joins(b, team)
    const asks = () => answerOf(inTeam(b, team), 'GET', '/projects')
    expect(await asks()).toEqual({ status: 200 })
    expect(await removal(team, id)).toEqual({ status: 200 })
    expect(await asks()).toEqual({ status: 403, type: notAMember })
    expect(await answerOf(b, 'GET', '/projects')).toEqual({ status: 200 })
    expect((await meOf(b)).teams).toEqual([])
    // Somebody who is out already, and an account that never was, read the same.
    expect(await removal(team, id)).toEqual({ status: 200 })
    expect(await removal(team, NEVER as string as UserId)).toEqual({ status: 200 })
  })

  it('may leave, and the others stay', async () => {
    const team = await teamOfA()
    await joins(b, team)
    const other = await joins(c, team)
    expect(await leave(b, team)).toEqual({ status: 204 })
    expect(await leave(b, team)).toEqual({ status: 403, type: notAMember })
    expect(await membersOf(team)).toEqual([
      [await idOf(a), 'owner'],
      [other, 'member'],
    ])
  })

  it('always have their owner, who cannot leave or be removed', async () => {
    const team = await teamOfA()
    const id = await idOf(a)
    const stays = { status: 409, type: ownerStays }
    expect(await leave(a, team)).toEqual(stays)
    expect(await removal(team, id)).toEqual(stays)
    expect(await membersOf(team)).toEqual([[id, 'owner']])
  })

  it('are never in a private workspace beside its person', async () => {
    const { workspaceId, id } = await meOf(a)
    await nameIt(b, 'Bo')
    const other = await idOf(b)
    for (const workspace of [workspaceId, NEVER]) {
      const joined = a.db.transaction((tx) => join(tx, workspace, other, now))
      await expect(joined).rejects.toMatchObject({ shown: { detail: 'Team not found' } })
    }
    expect(await membersOf(workspaceId)).toEqual([[id, 'owner']])
  })

  it('do not join a team that is deleted', async () => {
    const team = await teamOfA()
    await a.db.update(workspaces).set({ deletedUntil: now }).where(eq(workspaces.id, team))
    await expect(joins(b, team)).rejects.toMatchObject({ shown: { detail: 'Team not found' } })
    expect(await membersOf(team)).toHaveLength(1)
  })
})

describe('the name of a member', () => {
  const refused = { status: 422, type: yourNameFirst }

  it('is needed to make a team, and is kept in its parts', async () => {
    const before = await countOf('workspaces')
    await ok(a, 'PATCH', '/auth/me', { username: 'ada' })
    expect(await answerOf(a, 'POST', '/teams', BODY)).toEqual(refused)
    // A comma alone is no name.
    expect(await answerOf(a, 'POST', '/teams', { ...BODY, yourName: ',' })).toEqual(refused)
    expect(await meOf(a)).toMatchObject({ name: null, teams: [] })
    expect(await countOf('workspaces')).toBe(before)

    await ok(a, 'POST', '/teams', { ...BODY, yourName: 'Ada North' })
    const parts = { name: 'Ada North', givenName: 'Ada', middleName: null, familyName: 'North' }
    expect(await meOf(a)).toMatchObject({ ...parts, teams: [BODY] })
  })

  it('stays as it is when there is one', async () => {
    await nameIt(a, 'Ada')
    await ok(a, 'POST', '/teams', { ...BODY, yourName: 'Somebody Else' })
    expect(await meOf(a)).toMatchObject({ name: 'Ada', familyName: null, teams: [BODY] })
  })

  it('is asked for by the way into a team itself', async () => {
    const team = await teamOfA()
    const before = [await countOf('workspaces'), await countOf('workspace_members')]
    const by = await idOf(b)
    const shown = { shown: { type: yourNameFirst } }
    await expect(a.db.transaction((tx) => join(tx, team, by, now))).rejects.toMatchObject(shown)
    const made = a.db.transaction((tx) =>
      createTeam(tx, { by, from: { at: now, address: null, browser: null } }, BODY),
    )
    await expect(made).rejects.toMatchObject(shown)
    expect([await countOf('workspaces'), await countOf('workspace_members')]).toEqual(before)
  })
})

describe('the release before', () => {
  it('would still take the private one, which it finds as the oldest', async () => {
    // A server whose clock was set back a day since they registered.
    now = new Date(START.getTime() - 24 * HOUR)
    const team = await teamOfA()
    await joins(b, team)
    for (const who of [a, b]) {
      const { id, workspaceId } = await meOf(who)
      const { rows } = await a.db.execute(sql`
        select workspace_id from workspace_members where user_id = ${id} order by joined_at`)
      expect(rows.map((r) => r.workspace_id)).toEqual([workspaceId, team])
    }
  })
})

describe('two at the same time', () => {
  it('end with one member gone, whoever removed them', async () => {
    const team = await teamOfA()
    const id = await joins(b, team)
    const answers = await Promise.all([removal(team, id), removal(team, id), leave(b, team)])
    expect(answers.slice(0, 2)).toEqual([{ status: 200 }, { status: 200 }])
    // Who leaves may find the door closed already.
    expect([204, 403]).toContain(answers[2]!.status)
    expect(await membersOf(team)).toEqual([[await idOf(a), 'owner']])
  })

  it('a removal waits for a join that is not finished, and ends it', async () => {
    const team = await teamOfA()
    await nameIt(b, 'Bo')
    const id = await idOf(b)
    const removed = await expectBlockedWhile(
      a,
      (tx) => join(tx, team, id, now),
      () => removal(team, id),
    )
    expect(removed).toEqual({ status: 200 })
    expect(await membersOf(team)).toEqual([[await idOf(a), 'owner']])
  })

  it('a join waits for a removal that is not finished, and comes after it', async () => {
    const team = await teamOfA()
    const id = await joins(b, team)
    await expectBlockedWhile(
      a,
      (tx) => endMembership(tx, { workspaceId: team, isTeam: true, zone: 'UTC', by: id, now }, id),
      () => a.db.transaction((tx) => join(tx, team, id, now)),
    )
    expect(await membersOf(team)).toContainEqual([id, 'member'])
  })

  it('two joins make one member, also of one who is in already', async () => {
    const team = await teamOfA()
    await nameIt(b, 'Bo')
    const id = await idOf(b)
    const once = () => a.db.transaction((tx) => join(tx, team, id, now))
    await Promise.all([once(), once()])
    await once()
    const owner = await idOf(a)
    await a.db.transaction((tx) => join(tx, team, owner, now))
    expect(await membersOf(team)).toEqual([
      [owner, 'owner'],
      [id, 'member'],
    ])
  })
})
