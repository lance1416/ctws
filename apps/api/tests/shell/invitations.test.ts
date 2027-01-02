import { TEAM_REFUSALS, type UserId, type WorkspaceId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { users, workspaces } from '../../src/shell/auth/tables'
import { ok, send } from '../helpers/deletions'
import { appWithUser, databaseErrors, type Harness, secondUser } from '../helpers/harness'
import { everything } from '../helpers/snapshot'
import { inTeam, wrongHomes } from '../helpers/teams'

/** The owner of a team makes a link, and one person who has it gets in, with or without an account. */

const DAY = 24 * 3_600_000
const START = new Date('2026-12-28T10:00:00Z')
const { notAMember, ownerOnly, teamOnly, yourNameFirst } = TEAM_REFUSALS
const LINK_OVER = {
  type: 'urn:ctws:problem:link-over',
  title: 'This link does not work any more',
  status: 404,
}

let now: Date
/** The owner of the team, and two accounts that are in none and have no name. */
let a: Harness
let b: Harness
let c: Harness
let team: WorkspaceId

beforeEach(async () => {
  now = START
  a = await appWithUser('ada.north@example.com', { clock: () => now, env: { teams: true } })
  b = await secondUser(a, 'quill77@example.com')
  c = await secondUser(a, 'c@example.com')
  a.env.authRegistration = 'closed'
  const body = { name: 'Marsh Lane', color: 'teal', yourName: 'Ada North' }
  team = (await ok<{ id: WorkspaceId }>(a, 'POST', '/teams', body)).id
})
afterEach(async () => {
  vi.restoreAllMocks()
  try {
    expect(await wrongHomes(a)).toEqual([])
  } finally {
    await a.stop()
  }
})

type Made = { id: string; token: string; expiresAt: string }
type Listed = { id: string; madeAt: string; expiresAt: string; usedBy: string | null }
const invite = (to = team) => ok<Made>(inTeam(a, to), 'POST', '/teams/this/invitations')
const list = () =>
  ok(inTeam(a, team), 'GET', '/teams/this/invitations') as Promise<unknown> as Promise<Listed[]>
const withdraw = async (id: string, from = team) =>
  (await send(inTeam(a, from), 'DELETE', `/teams/this/invitations/${id}`)).statusCode
const anotherTeam = async () =>
  (await ok<{ id: WorkspaceId }>(a, 'POST', '/teams', { name: 'Mill', color: 'red' })).id

const nobody = () => ({ ...a, authed: { 'x-ctws-client': 'web' } })
const look = (token: string) => send(nobody(), 'POST', '/invitations/look', { token })
const join = (who: Harness, token: string, yourName?: string) =>
  send(who, 'POST', '/invitations/join', { token, ...(yourName && { yourName }) })
const register = (email: string, more: object = {}) =>
  send(nobody(), 'POST', '/auth/register', {
    email,
    password: 'correct horse battery',
    timezone: 'UTC',
    ...more,
  })
const codesOf = (answers: { statusCode: number }[]) => answers.map((r) => r.statusCode)

type Me = {
  id: UserId
  name: string | null
  workspaceId: WorkspaceId
  teams: { id: WorkspaceId; role: string }[]
}
const meOf = (who: Harness) => ok<Me>(who, 'GET', '/auth/me')
const nameIt = (who: Harness, givenName: string) => ok(who, 'PATCH', '/auth/me', { givenName })
const teamsOf = async (who: Harness) => (await meOf(who)).teams.map(({ id, role }) => [id, role])
const countOf = async (table: string) => {
  const { rows } = await a.db.execute(sql`select count(*)::int as n from ${sql.identifier(table)}`)
  return rows[0]!.n as number
}
/** What a registration makes, by table. */
const counts = () =>
  Promise.all(['users', 'workspaces', 'projects', 'sessions', 'workspace_members'].map(countOf))

describe('an invitation', () => {
  it('is made for seven days, and its token is told once and kept nowhere', async () => {
    const made = await invite()
    expect(made).toEqual({
      id: expect.any(String),
      token: expect.stringMatching(/^[\w-]{43}$/),
      expiresAt: new Date(START.getTime() + 7 * DAY).toISOString(),
    })
    expect(JSON.stringify(await everything(a))).not.toContain(made.token)
    expect(await list()).toEqual([
      { id: made.id, madeAt: START.toISOString(), expiresAt: made.expiresAt, usedBy: null },
    ])
  })

  it('is made, seen and withdrawn by the owner of the team only', async () => {
    const { id } = await invite()
    await join(b, (await invite()).token, 'Bo')
    const asks = [
      ['POST', ''],
      ['GET', ''],
      ['DELETE', `/${id}`],
    ] as const
    for (const [who, type] of [
      [inTeam(b, team), ownerOnly],
      [a, teamOnly],
    ] as const) {
      for (const [method, path] of asks) {
        const res = await send(who, method, `/teams/this/invitations${path}`)
        expect([res.statusCode, res.json().type]).toEqual([403, type])
      }
    }
    expect(await list()).toHaveLength(2)
  })

  it('is listed while it is open, and for ever once it was used, the newest first', async () => {
    const at = async (day: number) => {
      now = new Date(START.getTime() + day * DAY)
      return invite()
    }
    const [over, used, withdrawn, open] = [await at(0), await at(1), await at(2), await at(3)]
    await join(b, used.token, 'Bo Quill')
    expect(await withdraw(withdrawn.id)).toBe(204)
    const listed = async () => (await list()).map((i) => [i.id, i.usedBy])
    const [openRow, usedRow] = [
      [open.id, null],
      [used.id, 'Bo Quill'],
    ]
    expect(await listed()).toEqual([openRow, usedRow, [over.id, null]])
    now = new Date(START.getTime() + 9 * DAY)
    expect(await listed()).toEqual([openRow, usedRow])
  })

  it('cannot be withdrawn when it was used, was withdrawn, or is of another team', async () => {
    const [used, open] = [await invite(), await invite()]
    await join(b, used.token, 'Bo')
    expect(await withdraw(used.id)).toBe(404)
    expect(await withdraw(open.id, await anotherTeam())).toBe(404)
    expect((await look(open.token)).statusCode).toBe(200)
    expect([await withdraw(open.id), await withdraw(open.id)]).toEqual([204, 404])
  })
})

describe('a member who kept a second link', () => {
  const remove = (id: UserId) => send(inTeam(a, team), 'DELETE', `/teams/this/members/${id}`)

  it('is not let in by it after the owner removed them, nor is anybody', async () => {
    await invite()
    now = new Date(START.getTime() + 8 * DAY)
    const [used, second, third] = [await invite(), await invite(), await invite()]
    const ofOther = await invite(await anotherTeam())
    await join(b, used.token, 'Bo')
    const res = await remove((await meOf(b)).id)
    // Neither the one that was used nor the one that was over.
    expect([res.statusCode, res.json()]).toEqual([200, { withdrawn: 2 }])
    for (const { token } of [second, third]) {
      expect((await join(b, token)).json()).toEqual(LINK_OVER)
    }
    expect(await teamsOf(b)).toEqual([])
    expect((await list()).map((i) => i.id)).toEqual([used.id])
    expect((await look(ofOther.token)).statusCode).toBe(200)
  })

  it('may come back by it after they left', async () => {
    const [used, second] = [await invite(), await invite()]
    await join(b, used.token, 'Bo')
    expect((await send(inTeam(b, team), 'POST', '/teams/this/leave')).statusCode).toBe(204)
    expect((await join(b, second.token)).statusCode).toBe(200)
  })

  it('ends no link when the one to remove is not in the team, or not any more', async () => {
    const used = await invite()
    await join(b, used.token, 'Bo')
    const first = await invite()
    const bo = (await meOf(b)).id
    expect((await remove(bo)).json()).toEqual({ withdrawn: 1 })
    expect((await look(first.token)).statusCode).toBe(404)
    const { token } = await invite()
    for (const id of [bo, (await meOf(c)).id]) {
      const res = await remove(id)
      expect([res.statusCode, res.json()]).toEqual([200, { withdrawn: 0 }])
    }
    expect((await look(token)).statusCode).toBe(200)
  })

  it('ends no link when the removal is refused', async () => {
    const { token } = await invite()
    expect((await remove((await meOf(a)).id)).statusCode).toBe(409)
    expect((await look(token)).statusCode).toBe(200)
  })
})

describe('POST /invitations/look', () => {
  it('tells who invites to what, and does not use the link', async () => {
    const { token, expiresAt } = await invite()
    const told = { team: 'Marsh Lane', color: 'teal', invitedBy: 'Ada North', expiresAt }
    for (let n = 0; n < 10; n++) expect((await look(token)).json()).toEqual(told)
    expect((await join(b, token, 'Bo')).statusCode).toBe(200)
  })

  it('may be asked 20 times a minute', async () => {
    const answers = []
    for (let n = 0; n < 21; n++) answers.push(await look('a'.repeat(43)))
    expect(codesOf(answers)).toEqual([...Array(20).fill(404), 429])
    // Nothing proves who sends, so all are one sender, and another link waits as well.
    expect((await look((await invite()).token)).statusCode).toBe(429)
  })

  it('needs the header of the client', async () => {
    const { token } = await invite()
    const sent = { method: 'POST', url: '/api/v1/invitations/look', payload: { token } } as const
    expect((await a.app.inject(sent)).statusCode).toBe(403)
  })
})

describe('POST /invitations/join', () => {
  it('makes the account a member of that team', async () => {
    await nameIt(b, 'Bo')
    const res = await join(b, (await invite()).token)
    expect([res.statusCode, res.json()]).toEqual([200, { workspaceId: team }])
    expect(await teamsOf(b)).toEqual([[team, 'member']])
  })

  it('works for one of two at the same time', async () => {
    await nameIt(b, 'Bo')
    await nameIt(c, 'Cy')
    const before = await countOf('workspace_members')
    for (let round = 0; round < 5; round++) {
      const { token } = await invite()
      const answers = await Promise.all([join(b, token), join(c, token)])
      expect(codesOf(answers).sort(), `round ${round}`).toEqual([200, 404])
      expect(await countOf('workspace_members')).toBe(before + 1)
      await a.db.execute(sql`delete from workspace_members where role = 'member'`)
    }
  })

  it('needs a name, and the same link works with one', async () => {
    await ok(b, 'PATCH', '/auth/me', { username: 'quibble' })
    const { token } = await invite()
    const refused = await join(b, token)
    expect([refused.statusCode, refused.json().type]).toEqual([422, yourNameFirst])
    expect((await join(b, token, 'Bo Quill')).statusCode).toBe(200)
    expect(await meOf(b)).toMatchObject({ name: 'Bo Quill', teams: [{ id: team }] })
  })

  it('says that a link is over before it asks for a name, and keeps none', async () => {
    const { token, id } = await invite()
    await withdraw(id)
    expect((await join(b, token)).json()).toEqual(LINK_OVER)
    expect((await join(b, token, 'Bo')).json()).toEqual(LINK_OVER)
    expect((await meOf(b)).name).toBeNull()
  })

  it('leaves the link to another when the person is in the team already', async () => {
    const { token } = await invite()
    const res = await join(a, token)
    expect([res.statusCode, res.json()]).toEqual([200, { workspaceId: team }])
    expect(await teamsOf(a)).toEqual([[team, 'owner']])
    expect((await join(b, token, 'Bo')).statusCode).toBe(200)
  })

  it('uses one link of a person who sends two at once', async () => {
    await nameIt(b, 'Bo')
    const [one, two] = [await invite(), await invite()]
    const answers = await Promise.all([join(b, one.token), join(b, two.token)])
    expect(codesOf(answers)).toEqual([200, 200])
    const looks = await Promise.all([look(one.token), look(two.token)])
    expect(codesOf(looks).sort()).toEqual([200, 404])
  })

  it('needs a session', async () => {
    expect((await join(nobody(), (await invite()).token, 'Bo')).statusCode).toBe(401)
  })
})

describe('registration with an invitation', () => {
  const EMAIL = 'owen@example.com'
  const invited = (token: string, email = EMAIL, name = 'Owen') =>
    register(email, { invitation: token, name })

  it('stays closed without one', async () => {
    const res = await register(EMAIL)
    expect([res.statusCode, res.json().type]).toEqual([403, 'urn:ctws:problem:registration-closed'])
  })

  it('takes the link and the name together, or neither', async () => {
    const { token } = await invite()
    for (const more of [{ invitation: token }, { name: 'Owen' }, { invitation: token, name: ' ' }])
      expect((await register(EMAIL, more)).statusCode).toBe(400)
    expect((await look(token)).statusCode).toBe(200)
  })

  it.each([
    ['Owen Park', { name: 'Owen Park', givenName: 'Owen', familyName: 'Park' }],
    ['苏晴', { name: '苏晴', givenName: '晴', familyName: '苏' }],
  ])('makes the account of %s, its own workspace, and a member', async (name, parts) => {
    const { token } = await invite()
    const res = await invited(token, EMAIL, name)
    expect(res.statusCode, res.body).toBe(201)
    const cookie = String(res.headers['set-cookie']).split(';')[0]!
    const me = await meOf({ ...a, cookie, authed: { cookie } })
    expect(me).toMatchObject({
      ...parts,
      role: 'member',
      workspaceId: res.json().workspaceId,
      teams: [{ id: team, role: 'member' }],
    })
    // The release before takes the oldest for the person's own.
    const { rows } = await a.db.execute(sql`
      select workspace_id from workspace_members where user_id = ${me.id} order by joined_at`)
    expect(rows.map((r) => r.workspace_id)).toEqual([me.workspaceId, team])
    expect(await list()).toMatchObject([{ usedBy: name }])
    expect((await look(token)).json()).toEqual(LINK_OVER)
  })

  it('tells that an e-mail is taken only with a link that works, which stays', async () => {
    const { token } = await invite()
    const before = await counts()
    const errors = databaseErrors(a)
    const taken = await invited(token, 'quill77@example.com')
    expect([taken.statusCode, taken.json().type]).toEqual([409, 'urn:ctws:problem:email-taken'])
    expect(errors).toEqual([])
    for (const email of ['quill77@example.com', EMAIL]) {
      const res = await invited('guess', email)
      expect(res.json()).toEqual(LINK_OVER)
      expect(res.headers['set-cookie']).toBeUndefined()
    }
    expect(await counts()).toEqual(before)
    expect((await invited(token)).statusCode).toBe(201)
  })

  it('makes one account of two links used at once with one e-mail', async () => {
    const [one, other] = [await invite(), await invite()]
    const errors = databaseErrors(a)
    const answers = await Promise.all([invited(one.token), invited(other.token)])
    expect(codesOf(answers).sort()).toEqual([201, 409])
    expect(answers.find((r) => r.statusCode === 409)!.json().type).toBe(
      'urn:ctws:problem:email-taken',
    )
    expect(errors).toEqual([])
    expect((await list()).filter((i) => i.usedBy === null)).toHaveLength(1)
  })

  it('makes no account for a name that is none', async () => {
    const { token } = await invite()
    const before = await counts()
    const res = await invited(token, EMAIL, ',')
    expect([res.statusCode, res.json().type]).toEqual([422, yourNameFirst])
    expect(await counts()).toEqual(before)
    expect((await look(token)).statusCode).toBe(200)
  })

  it.each([
    ['two people', 'mei@example.com'],
    ['one person twice', EMAIL],
  ])('makes one account and one member of two at the same time: %s', async (_who, other) => {
    const { token } = await invite()
    const before = await counts()
    const answers = await Promise.all([invited(token), invited(token, other)])
    expect(codesOf(answers).sort()).toEqual([201, 404])
    expect(answers.find((r) => r.statusCode === 404)!.json()).toEqual(LINK_OVER)
    // A member of the private workspace, and one of the team.
    expect(await counts()).toEqual(before.map((n, table) => n + (table === 4 ? 2 : 1)))
  })

  it('works for one, when an account joins with the same link at the same time', async () => {
    await nameIt(b, 'Bo')
    const { token } = await invite()
    const before = await countOf('users')
    const [made, joined] = await Promise.all([invited(token), join(b, token)])
    const isMade = made.statusCode === 201
    expect(codesOf([made, joined])).toEqual(isMade ? [201, 404] : [404, 200])
    expect(await countOf('users')).toBe(before + (isMade ? 1 : 0))
    expect(await list()).toMatchObject([{ usedBy: isMade ? 'Owen' : 'Bo' }])
  })
})

describe('a link that does not work', () => {
  const answersTo = async (token: string) => [
    await look(token),
    await join(c, token, 'Cy'),
    await register('owen@example.com', { invitation: token, name: 'Owen' }),
  ]
  const expectOver = async (token: string) => {
    for (const res of await answersTo(token)) expect(res.json()).toEqual(LINK_OVER)
  }

  it('works for seven days and not a second more', async () => {
    const { token } = await invite()
    now = new Date(START.getTime() + 7 * DAY - 1000)
    expect((await look(token)).statusCode).toBe(200)
    now = new Date(START.getTime() + 7 * DAY + 1000)
    await expectOver(token)
  })

  it('has one answer, whatever the reason', async () => {
    const over = await invite()
    now = new Date(START.getTime() + 8 * DAY)
    const [used, withdrawn] = [await invite(), await invite()]
    const deleted = await anotherTeam()
    const ofDeleted = await invite(deleted)
    await join(b, used.token, 'Bo')
    await withdraw(withdrawn.id)
    await a.db.update(workspaces).set({ deletedUntil: now }).where(eq(workspaces.id, deleted))
    // After days away his session is renewed, which the first answer would say.
    await meOf(c)
    const before = await counts()

    const links = { over, used, withdrawn, ofDeleted }
    const tokens = Object.entries(links).map(([why, { token }]) => [why, token] as const)
    const seen = new Set<string>()
    for (const [why, token] of [...tokens, ['never', 'a'.repeat(43)], ['cut', 'abc']] as const) {
      for (const [n, res] of (await answersTo(token)).entries()) {
        expect(res.json(), why).toEqual(LINK_OVER)
        // All but the counts of the limits, and the real clock.
        const rest = Object.entries(res.headers).filter(([k]) => !/^(date|x-ratelimit-)/.test(k))
        seen.add(JSON.stringify([n, rest]))
      }
    }
    // One set of headers for each of the three that were asked.
    expect(seen.size).toBe(3)
    expect(await counts()).toEqual(before)
  })

  /** What the owner is told who would make, see or withdraw a link. */
  const ownerAsks = async (id: string) => {
    const at = '/teams/this/invitations'
    const asks = [['POST', at] as const, ['GET', at] as const, ['DELETE', `${at}/${id}`] as const]
    const answers = []
    for (const [method, url] of asks) {
      const res = await send(inTeam(a, team), method, url)
      answers.push([res.statusCode, res.json().type])
    }
    return answers
  }
  const closed = Array(3).fill([403, notAMember])

  it('is every link while TEAMS is off, and the owner can do nothing with one', async () => {
    const { id, token } = await invite()
    a.env.teams = false
    await expectOver(token)
    expect(await ownerAsks(id)).toEqual(closed)
    a.env.teams = true
    expect((await look(token)).statusCode).toBe(200)
  })

  it('is every link of a team while it is deleted, and each works once it is back', async () => {
    const { id, token } = await invite()
    const before = await counts()
    const { undo } = await ok(inTeam(a, team), 'POST', '/teams/this/remove', { name: 'Marsh Lane' })
    await expectOver(token)
    expect(await ownerAsks(id)).toEqual(closed)
    expect(await counts()).toEqual(before)

    await ok(a, 'POST', `/deletions/${undo.deletionId}/restore`)
    expect((await list()).map((one) => one.id)).toEqual([id])
    expect((await join(b, token, 'Bo')).statusCode).toBe(200)
    expect(await teamsOf(b)).toEqual([[team, 'member']])
  })

  it('is one of an owner while he is disabled', async () => {
    const { token } = await invite()
    const disable = (disabledAt: Date | null) =>
      a.db.update(users).set({ disabledAt }).where(eq(users.email, 'ada.north@example.com'))
    await disable(now)
    await expectOver(token)
    await disable(null)
    expect((await look(token)).statusCode).toBe(200)
  })
})

it('leaves the token in no log and no row', async () => {
  const { token } = await invite()
  await nameIt(b, 'Bo')
  const lines = vi.spyOn(console, 'error').mockImplementation(() => {})
  await a.db.execute(sql`alter table invitations rename to invitations_elsewhere`)
  const failed = [
    await look(token),
    await join(b, token),
    await register('owen@example.com', { invitation: token, name: 'Owen' }),
  ]
  expect(codesOf(failed)).toEqual([500, 500, 500])
  expect(lines).toHaveBeenCalledTimes(3)
  await a.db.execute(sql`alter table invitations_elsewhere rename to invitations`)
  expect((await join(b, token)).statusCode).toBe(200)
  const kept = JSON.stringify([lines.mock.calls, await everything(a), await list()])
  expect(kept).not.toContain(token)
})
