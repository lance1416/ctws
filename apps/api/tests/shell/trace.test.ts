import { randomUUID } from 'node:crypto'
import {
  KEPT_OF_ACCOUNT,
  KEPT_OF_NOBODY,
  TRACED,
  type Traced,
  type TraceResponse,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../../src/app'
import { hubSource } from '../../src/modules'
import { sweepTrace } from '../../src/shell/trace'
import { listed, ok, restore, send } from '../helpers/deletions'
import { appWithUser, type Harness, secondUser } from '../helpers/harness'
import { everything } from '../helpers/snapshot'
import { inTeam } from '../helpers/teams'

/** The admin sees who signed in, and who let whom into a team, from where; nobody else does. */

const DAY = 24 * 3_600_000
const START = new Date('2027-01-12T14:02:00Z')
const PASSWORD = 'correct horse battery'
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0'

let now: Date
/** The admin, and two accounts. */
let a: Harness
let b: Harness
let c: Harness

beforeEach(async () => {
  now = START
  a = await appWithUser('ada@example.com', {
    clock: () => now,
    env: { teams: true, authRateLimitMax: 1000, authCeiling: 1000 },
  })
  b = await secondUser(a, 'bo@example.com')
  c = await secondUser(a, 'cy@example.com')
  await a.db.execute(sql`truncate trace_lines`)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await a.stop()
})

type Row = {
  id: string
  what: Traced
  user_id: string | null
  about_id: string | null
  team_id: string | null
  address: string | null
  browser: string | null
}
const rows = async () =>
  (await a.db.execute(sql`select * from trace_lines order by at, id`)).rows as unknown as Row[]
/** What happened, by whom, to whom and in which team; and then forgets it. */
async function told() {
  const lines = (await rows()).map((r) => [r.what, r.user_id, r.about_id, r.team_id])
  await a.db.execute(sql`truncate trace_lines`)
  return lines
}
const read = (query = '', who = a) => ok<TraceResponse>(who, 'GET', `/admin/trace${query}`)
const idOf = async (who: Harness) => (await ok<{ id: UserId }>(who, 'GET', '/auth/me')).id
const nobody = (headers: object = {}) => ({
  ...a,
  authed: { 'x-ctws-client': 'web', ...headers } as Record<string, string>,
})
const cookieOf = (res: Awaited<ReturnType<typeof send>>) =>
  String(res.headers['set-cookie']).split(';')[0]!
const signIn = (email: string, password = PASSWORD, headers: object = {}) =>
  send(nobody(headers), 'POST', '/auth/login', { email, password })
/** Lines as they are wanted, not made by a request. */
async function addLines(lines: { at: Date; what?: Traced; by?: UserId; address?: string }[]) {
  const given = lines.map(({ at, what = 'signed_in', by = null, address = null }) => ({
    id: randomUUID(),
    at: at.toISOString(),
    what,
    user_id: by,
    address,
  }))
  await a.db.execute(sql`
    insert into trace_lines (id, at, what, user_id, address)
    select id, at, what, user_id, address
    from jsonb_populate_recordset(null::trace_lines, ${JSON.stringify(given)}::jsonb)`)
}
/** From here on no line can be written. */
const breakTheLog = () => a.db.execute(sql`alter table trace_lines rename column what to other`)

async function aTeam() {
  const body = { name: 'Marsh Lane', color: 'teal', yourName: 'Ada North' }
  const { id } = await ok<{ id: WorkspaceId }>(a, 'POST', '/teams', body)
  return id
}
const invite = (team: WorkspaceId) =>
  ok<{ id: string; token: string }>(inTeam(a, team), 'POST', '/teams/this/invitations')
const join = (who: Harness, token: string, yourName: string) =>
  send(who, 'POST', '/invitations/join', { token, yourName })

describe('a sign-in', () => {
  it('leaves a line with the account, the address and the browser, and so does its end', async () => {
    const res = await signIn('bo@example.com', PASSWORD, { 'user-agent': FIREFOX })
    const cookie = cookieOf(res)
    await ok(nobody({ cookie }), 'POST', '/auth/logout')
    const bo = await idOf(b)
    expect(await rows()).toMatchObject([
      { what: 'signed_in', user_id: bo, address: '127.0.0.1', browser: 'Firefox on Windows' },
      { what: 'signed_out', user_id: bo, address: '127.0.0.1', browser: null },
    ])
  })

  it('comes with a new account too, which has a session from the start', async () => {
    const d = await secondUser(a, 'di@example.com')
    expect(await told()).toEqual([['signed_in', await idOf(d), null, null]])
  })

  it('that is refused says whose account it was for, and when there is none only that', async () => {
    expect((await signIn('bo@example.com', 'not the password')).statusCode).toBe(401)
    expect((await signIn('nobody@example.com')).statusCode).toBe(401)
    await a.db.execute(sql`update users set disabled_at = now() where email = 'cy@example.com'`)
    expect((await signIn('cy@example.com')).statusCode).toBe(401)
    const { rows: cy } = await a.db.execute(
      sql`select id from users where email = 'cy@example.com'`,
    )
    expect(await told()).toEqual([
      ['sign_in_refused', await idOf(b), null, null],
      ['sign_in_refused', null, null, null],
      ['sign_in_refused', cy[0]!.id, null, null],
    ])
  })

  it('keeps nothing of what was typed', async () => {
    const typed = ['hunter2-secret@example.com', 'hunter2-secret']
    expect((await signIn(typed[0]!, 'another-secret')).statusCode).toBe(401)
    // No address, so nobody tried to sign in.
    expect((await signIn(typed[1]!, 'another-secret')).statusCode).toBe(400)
    await signIn('bo@example.com', 'another-secret', { 'user-agent': 'hunter2-secret' })
    expect(await rows()).toHaveLength(2)
    expect(JSON.stringify(await everything(a))).not.toMatch(/hunter2|another-secret/)
  })

  it('has the address of the connection, whatever a header says', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '203.0.113.9' }
    await signIn('bo@example.com', PASSWORD, headers)
    expect(await rows()).toMatchObject([{ address: '127.0.0.1' }])
  })

  it('works, and is refused, as before when its line cannot be written, which is logged', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await breakTheLog()
    const res = await signIn('bo@example.com')
    expect(res.statusCode).toBe(200)
    expect((await signIn('bo@example.com', 'not the password')).statusCode).toBe(401)
    const cookie = cookieOf(res)
    await ok(nobody({ cookie }), 'POST', '/auth/logout')
    expect((await send(nobody({ cookie }), 'GET', '/auth/me')).statusCode).toBe(401)
    expect(said.mock.calls.map(([line]) => JSON.parse(String(line)).work)).toContain('trace')
    expect(String(said.mock.calls)).not.toContain('bo@example.com')
  })

  it('of an account that there is not ends no session and says no sign-out', async () => {
    await ok(nobody(), 'POST', '/auth/logout')
    await ok(nobody({ cookie: 'ctws_session=guess' }), 'POST', '/auth/logout')
    expect(await told()).toEqual([])
  })
})

describe('a password', () => {
  it('leaves a line when it is changed, when a link is made, and when the link is used', async () => {
    const [ada, bo] = [await idOf(a), await idOf(b)]
    const next = 'a much longer passphrase'
    await ok(b, 'POST', '/auth/password', { current: PASSWORD, next })
    const { token } = await ok<{ token: string }>(a, 'POST', `/admin/users/${bo}/reset-link`)
    await ok(nobody(), 'POST', '/auth/reset', { token, password: next })
    expect(JSON.stringify(await rows())).not.toContain(token)
    expect(await told()).toEqual([
      ['password_changed', bo, null, null],
      ['reset_link_made', ada, bo, null],
      ['password_reset', bo, null, null],
    ])
  })

  it('leaves none when nothing is changed', async () => {
    const wrong = { current: 'not the password', next: 'a much longer passphrase' }
    expect((await send(b, 'POST', '/auth/password', wrong)).statusCode).toBeGreaterThan(399)
    const guess = { token: 'guess', password: wrong.next }
    expect((await send(nobody(), 'POST', '/auth/reset', guess)).statusCode).toBe(404)
    const url = `/admin/users/${randomUUID()}/reset-link`
    expect((await send(a, 'POST', url)).statusCode).toBe(404)
    expect(await told()).toEqual([])
  })
})

describe('a team', () => {
  it('leaves one line for each thing that is done with it', async () => {
    const [ada, bo, cy] = [await idOf(a), await idOf(b), await idOf(c)]
    const team = await aTeam()
    const links = [await invite(team), await invite(team), await invite(team), await invite(team)]
    await ok(inTeam(a, team), 'DELETE', `/teams/this/invitations/${links[0]!.id}`)
    await join(b, links[1]!.token, 'Bo Quill')
    await join(c, links[2]!.token, 'Cy Reed')
    await ok(inTeam(b, team), 'POST', '/teams/this/leave')
    await ok(inTeam(a, team), 'DELETE', `/teams/this/members/${cy}`)
    await ok(inTeam(a, team), 'POST', '/teams/this/remove', { name: 'Marsh Lane' })
    await restore(a, (await listed(a)).deletions[0]!.id)
    expect(await told()).toEqual([
      ['team_made', ada, null, team],
      ...links.map(() => ['invited', ada, null, team]),
      ['invitation_withdrawn', ada, null, team],
      ['joined', bo, null, team],
      ['joined', cy, null, team],
      ['left', bo, null, team],
      ['removed', ada, cy, team],
      ['team_deleted', ada, null, team],
      ['team_restored', ada, null, team],
    ])
  })

  it('has the line of a new account that came by a link, and the sign-in of it', async () => {
    const team = await aTeam()
    const { token } = await invite(team)
    await told()
    const account = { email: 'di@example.com', password: PASSWORD, timezone: 'UTC' }
    const body = { ...account, invitation: token, name: 'Di Moss' }
    const { id } = await ok<{ id: string }>(nobody(), 'POST', '/auth/register', body)
    expect(await told()).toEqual([
      ['joined', id, null, team],
      ['signed_in', id, null, null],
    ])
  })

  it('leaves none when nothing changed', async () => {
    const id = randomUUID()
    const body = { id, name: 'Marsh Lane', color: 'teal', yourName: 'Ada North' }
    await ok(a, 'POST', '/teams', body)
    const team = id as WorkspaceId
    const { token } = await invite(team)
    await told()
    await ok(a, 'POST', '/teams', body)
    // In it already, and not in it.
    await join(a, token, 'Ada North')
    await ok(inTeam(a, team), 'DELETE', `/teams/this/members/${await idOf(c)}`)
    await join(b, 'guess', 'Bo Quill')
    await send(inTeam(a, team), 'POST', '/teams/this/remove', { name: 'Another' })
    await send(inTeam(a, team), 'DELETE', `/teams/this/invitations/${randomUUID()}`)
    expect(await told()).toEqual([])
  })

  it('does not change, nor does a password, when the line cannot be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const team = await aTeam()
    const [open, used] = [await invite(team), await invite(team)]
    await join(b, used.token, 'Bo Quill')
    const gone = await ok<{ id: WorkspaceId }>(a, 'POST', '/teams', { name: 'Mill', color: 'red' })
    await ok(inTeam(a, gone.id), 'POST', '/teams/this/remove', { name: 'Mill' })
    const bo = await idOf(b)
    const { token } = await ok<{ token: string }>(a, 'POST', `/admin/users/${bo}/reset-link`)
    const deletion = (await listed(a)).deletions[0]!.id
    await ok(c, 'PATCH', '/auth/me', { givenName: 'Cy' })
    await breakTheLog()
    const before = await everything(a)
    const next = 'a much longer passphrase'
    const asks: [Harness, Parameters<typeof send>[1], string, object?][] = [
      [a, 'POST', '/teams', { name: 'New', color: 'blue' }],
      [inTeam(a, team), 'POST', '/teams/this/invitations'],
      [inTeam(a, team), 'DELETE', `/teams/this/invitations/${open.id}`],
      [inTeam(a, team), 'DELETE', `/teams/this/members/${bo}`],
      [inTeam(b, team), 'POST', '/teams/this/leave'],
      [inTeam(a, team), 'POST', '/teams/this/remove', { name: 'Marsh Lane' }],
      [a, 'POST', `/deletions/${deletion}/restore`],
      [c, 'POST', '/invitations/join', { token: open.token }],
      [b, 'POST', '/auth/password', { current: PASSWORD, next }],
      [a, 'POST', `/admin/users/${bo}/reset-link`],
      [nobody(), 'POST', '/auth/reset', { token, password: next }],
      [
        nobody(),
        'POST',
        '/auth/register',
        {
          email: 'di@example.com',
          password: PASSWORD,
          timezone: 'UTC',
          invitation: open.token,
          name: 'Di',
        },
      ],
    ]
    for (const [who, method, url, body] of asks) {
      expect((await send(who, method, url, body)).statusCode, url).toBe(500)
    }
    expect(await everything(a)).toEqual(before)
  })
})

describe('GET /admin/trace', () => {
  it('is for the admin: not for a member, the owner of a team, or nobody', async () => {
    const team = await aTeam()
    await join(b, (await invite(team)).token, 'Bo Quill')
    // B owns a team of his own, made while he was an admin.
    const role = (to: string) =>
      a.db.execute(sql`update users set role = ${to} where email = 'bo@example.com'`)
    await role('admin')
    const own = await ok<{ id: WorkspaceId }>(b, 'POST', '/teams', { name: 'Mill', color: 'red' })
    await role('member')
    for (const who of [b, inTeam(b, team), inTeam(b, own.id), c]) {
      const res = await send(who, 'GET', '/admin/trace')
      expect([res.statusCode, res.json().type]).toEqual([403, 'urn:ctws:problem:admin-required'])
    }
    expect((await send(nobody(), 'GET', '/admin/trace')).statusCode).toBe(401)
  })

  it('tells who, whom and which team by what they are called now, newest first', async () => {
    const team = await aTeam()
    await join(b, (await invite(team)).token, 'Bo Quill')
    await told()
    now = new Date(START.getTime() + 1000)
    await ok(inTeam(a, team), 'DELETE', `/teams/this/members/${await idOf(b)}`)
    now = new Date(START.getTime() + 2000)
    await signIn('cy@example.com', 'not the password', { 'user-agent': FIREFOX })
    await ok(inTeam(a, team), 'PATCH', '/teams/this', { name: 'Marsh Road' })

    const ada = { id: await idOf(a), name: 'Ada North', email: 'ada@example.com' }
    const bo = { id: await idOf(b), name: 'Bo Quill', email: 'bo@example.com' }
    const cy = { id: await idOf(c), name: null, email: 'cy@example.com' }
    const answer = await read()
    expect(answer).toEqual({
      lines: [
        {
          id: expect.any(String),
          at: '2027-01-12T14:02:02.000Z',
          what: 'sign_in_refused',
          account: cy,
          about: null,
          team: null,
          address: '127.0.0.1',
          browser: 'Firefox on Windows',
        },
        {
          id: expect.any(String),
          at: '2027-01-12T14:02:01.000Z',
          what: 'removed',
          account: ada,
          about: bo,
          team: { id: team, name: 'Marsh Road', color: 'teal' },
          address: '127.0.0.1',
          browser: null,
        },
      ],
      total: 2,
      all: 2,
      whats: [
        { what: 'sign_in_refused', count: 1 },
        { what: 'removed', count: 1 },
      ],
      accounts: expect.any(Array),
      days: [{ day: '2027-01-12', count: 2 }],
      isFull: false,
      page: { limit: 50, nextCursor: null },
    })
    expect(new Set(answer.accounts)).toEqual(
      new Set([
        { account: ada, count: 1 },
        { account: cy, count: 1 },
      ]),
    )
  })

  it('still has the lines of an account and a team that are gone for ever', async () => {
    const team = await aTeam()
    const bo = await idOf(b)
    await join(b, (await invite(team)).token, 'Bo Quill')
    await ok(inTeam(a, team), 'DELETE', `/teams/this/members/${bo}`)
    await a.db.execute(sql`delete from workspaces where id = ${team}`)
    await a.db.execute(sql`delete from workspaces where id in (
      select workspace_id from workspace_members where user_id = ${bo})`)
    await a.db.execute(sql`delete from users where id = ${bo}`)
    const { lines } = await read()
    const noName = { id: bo, name: null, email: null }
    const noTeam = { id: team, name: null, color: null }
    expect(lines.map((l) => [l.what, l.account?.id === bo, l.about, l.team])).toEqual([
      ['removed', false, noName, noTeam],
      ['joined', true, null, noTeam],
      ['invited', false, null, noTeam],
      ['team_made', false, null, noTeam],
    ])
    expect(lines[1]!.account).toEqual(noName)
  })

  it('finds by an account, also one that it was done to, and by an address', async () => {
    const team = await aTeam()
    const bo = await idOf(b)
    await join(b, (await invite(team)).token, 'Bo Quill')
    await ok(inTeam(a, team), 'DELETE', `/teams/this/members/${bo}`)
    await told()
    await signIn('bo@example.com')
    await signIn('ada@example.com')
    await ok(a, 'POST', `/admin/users/${bo}/reset-link`)
    await addLines([{ at: START, what: 'sign_in_refused', address: '2001:db8:4f1a:22::61f4' }])
    const found = async (query: string) => {
      const { lines, total, all, days } = await read(query)
      expect([lines.length, all]).toEqual([total, 4])
      expect(days.reduce((n, d) => n + d.count, 0)).toBe(total)
      return lines.map((l) => l.what).sort()
    }
    expect(await found('?q=bo%20QUILL')).toEqual(['reset_link_made', 'signed_in'])
    expect(await found('?q=bo@example')).toEqual(['reset_link_made', 'signed_in'])
    expect(await found('?q=4F1A:22')).toEqual(['sign_in_refused'])
    expect(await found('?q=%25')).toEqual([])
    expect(await found(`?account=${bo}`)).toEqual(['signed_in'])
    expect(await found('?account=unknown')).toEqual(['sign_in_refused'])
    expect(await found('?what=signed_in')).toEqual(['signed_in', 'signed_in'])
    expect(await found(`?what=signed_in&account=${bo}&q=127.0`)).toEqual(['signed_in'])
    expect((await send(a, 'GET', '/admin/trace?what=nothing')).statusCode).toBe(400)
  })

  it('has every line of thousands, page by page, with each day and the total', async () => {
    const ada = await idOf(a)
    await addLines(
      Array.from({ length: 2500 }, (_, i) => ({
        // Several at one instant, over the end of a page too.
        at: new Date(START.getTime() - Math.floor(i / 7) * 3_600_000),
        by: ada,
      })),
    )
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const query: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      const { lines, total, all, page } = await read(`?limit=200${query}`)
      expect([total, all]).toEqual([2500, 2500])
      seen.push(...lines.map((l) => l.id))
      cursor = page.nextCursor
      // A line that comes in the meantime moves nothing.
      if (seen.length === 200) await addLines([{ at: new Date(START.getTime() + 1) }])
      if (seen.length === 200) await a.db.execute(sql`delete from trace_lines where at > ${START}`)
    } while (cursor)
    expect(seen).toHaveLength(2500)
    expect(new Set(seen).size).toBe(2500)
    expect((await read()).lines).toHaveLength(50)
  })

  it('has the days of who reads it', async () => {
    await addLines([{ at: new Date('2027-01-12T03:00:00Z') }, { at: START }])
    expect((await read()).days).toEqual([{ day: '2027-01-12', count: 2 }])
    await ok(a, 'PATCH', '/auth/me', { timezone: 'America/Toronto' })
    expect((await read()).days).toEqual([
      { day: '2027-01-12', count: 1 },
      { day: '2027-01-11', count: 1 },
    ])
  })
})

describe('what is kept', () => {
  it('goes after 90 days', async () => {
    await signIn('bo@example.com')
    const bo = await idOf(b)
    now = new Date(START.getTime() + 90 * DAY)
    await sweepTrace(a.db, now)
    // No session lasts as long: the admin signs in again each time, which is a line too.
    const whose = async () => {
      const cookie = cookieOf(await signIn('ada@example.com'))
      const { lines } = await read('', nobody({ cookie }))
      await a.db.execute(sql`delete from trace_lines where user_id <> ${bo}`)
      return lines.slice(1).map((l) => l.account?.id)
    }
    expect(await whose()).toEqual([bo])
    now = new Date(START.getTime() + 91 * DAY)
    // It shows no more, whether or not it is removed yet.
    expect(await whose()).toEqual([])
    expect(await rows()).toHaveLength(1)
    await sweepTrace(a.db, now)
    expect(await rows()).toHaveLength(0)
  })

  /** Lines of one account, or of none: `many` of them, a second apart, back from `START`. */
  const flood = (many: number, what: Traced, by: UserId | null) =>
    a.db.execute(sql`
      insert into trace_lines (id, at, what, user_id)
      select gen_random_uuid(), ${START.toISOString()}::timestamptz - make_interval(secs => n),
        ${what}::text, ${by}::uuid
      from generate_series(1, ${many}) n`)
  /** How many lines each has of a kind, and how many seconds ago the oldest is. */
  const kept = async (what: Traced) => {
    const { rows: found } = await a.db.execute(sql`
      select user_id, count(*)::int as n,
        extract(epoch from ${START.toISOString()}::timestamptz - min(at))::int as ago
      from trace_lines where what = ${what} group by user_id`)
    return new Map(found.map((r) => [r.user_id as UserId | null, [r.n, r.ago]]))
  }

  it('of who has no account, or of one account, puts out no line of another', async () => {
    const [ada, bo, cy] = [await idOf(a), await idOf(b), await idOf(c)]
    // The oldest of all, so that any bound that they share would take them.
    await addLines([
      { at: new Date(START.getTime() - 2 * DAY), what: 'sign_in_refused', by: ada },
      { at: new Date(START.getTime() - 2 * DAY), what: 'sign_in_refused', by: bo },
      { at: new Date(START.getTime() - 2 * DAY), what: 'joined', by: cy },
    ])
    await flood(KEPT_OF_NOBODY, 'sign_in_refused', null)
    await sweepTrace(a.db, now)
    expect((await kept('sign_in_refused')).get(null)).toEqual([KEPT_OF_NOBODY, KEPT_OF_NOBODY])
    await flood(500, 'sign_in_refused', null)
    await flood(KEPT_OF_ACCOUNT + 500, 'sign_in_refused', cy)
    await sweepTrace(a.db, now)
    const refused = await kept('sign_in_refused')
    expect(refused.get(ada)?.[0]).toBe(1)
    expect(refused.get(bo)?.[0]).toBe(1)
    // Of those the newest: two of each second up to the 500th.
    expect(refused.get(null)).toEqual([KEPT_OF_NOBODY, KEPT_OF_NOBODY - 500])
    expect(refused.get(cy)).toEqual([KEPT_OF_ACCOUNT, KEPT_OF_ACCOUNT])
    expect((await kept('joined')).get(cy)?.[0]).toBe(1)
  })

  it('of sign-ins and sign-outs is bounded too, each kind by itself, and no other kind', async () => {
    const bo = await idOf(b)
    for (const what of ['signed_in', 'signed_out', 'invited'] as const)
      await flood(KEPT_OF_ACCOUNT + 5, what, bo)
    await flood(5, 'sign_in_refused', bo)
    await sweepTrace(a.db, now)
    expect((await kept('signed_in')).get(bo)?.[0]).toBe(KEPT_OF_ACCOUNT)
    expect((await kept('signed_out')).get(bo)?.[0]).toBe(KEPT_OF_ACCOUNT)
    expect((await kept('sign_in_refused')).get(bo)?.[0]).toBe(5)
    expect((await kept('invited')).get(bo)?.[0]).toBe(KEPT_OF_ACCOUNT + 5)
  })

  it('says that it is not all only once a bound was reached', async () => {
    const bo = await idOf(b)
    await flood(KEPT_OF_ACCOUNT - 1, 'signed_in', bo)
    // More than one account may have, but of nobody, and of a kind without a bound.
    await flood(KEPT_OF_ACCOUNT, 'sign_in_refused', null)
    await flood(KEPT_OF_ACCOUNT, 'invited', bo)
    expect((await read()).isFull).toBe(false)
    await addLines([{ at: START, what: 'signed_in', by: bo }])
    expect((await read()).isFull).toBe(true)
    // Of the whole list, whatever is asked.
    expect((await read('?what=joined')).isFull).toBe(true)
  })

  const startAnother = async () => {
    const app = await buildApp({
      env: a.env,
      db: a.db,
      modules: a.modules,
      hub: hubSource,
      clock: () => now,
    })
    await app.ready()
    return app
  }

  it('is cleaned up once the server has started, which does not wait for it', async () => {
    await addLines([{ at: new Date(START.getTime() - 91 * DAY) }, { at: START }])
    const app = await a.db.transaction(async (tx) => {
      await tx.execute(sql`lock table trace_lines in access exclusive mode`)
      return startAnother()
    })
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1), { timeout: 10_000 })
    await app.close()
  })

  it('does not stop the start when it cannot be cleaned up, and the log says so', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await a.db.execute(sql`alter table trace_lines rename column at to other`)
    const app = await startAnother()
    await vi.waitFor(() =>
      expect(said.mock.calls.map(([line]) => JSON.parse(String(line)).work)).toEqual(['trace']),
    )
    await app.close()
  })

  it('holds each kind of line, and no other', async () => {
    await addLines(TRACED.map((what) => ({ at: START, what })))
    expect((await read()).whats.map((one) => one.what)).toEqual([...TRACED])
    await expect(
      a.db.execute(sql`update trace_lines set what = 'typed a password'`),
    ).rejects.toMatchObject({ cause: { constraint: 'trace_lines_what_check' } })
  })
})
