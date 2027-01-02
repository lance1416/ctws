import { userId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../src/platform/config'
import { withApp } from '../../helpers/app'
import { everything } from '../../helpers/snapshot'

/** An admin makes a link, and whoever has it sets the new password of that one account, once. */

const START = new Date('2026-12-28T10:00:00Z')
const DAY = 24 * 3_600_000
const OLD = 'correct horse battery'
const NEW = 'a much longer passphrase'
const headers = { 'x-ctws-client': 'web' }

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const stop of cleanups.splice(0)) await stop()
})

/** A closed instance with an admin and two members, each signed in. */
async function setup(env: Partial<Env> = {}) {
  let now = START
  const ctx = await withApp({ authRegistration: 'closed', ...env }, { clock: () => now })
  cleanups.push(ctx.stop)

  const post = (url: string, payload?: object, cookie?: string) =>
    ctx.app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      headers: { ...headers, ...(cookie ? { cookie } : {}) },
      ...(payload ? { payload } : {}),
    })
  const signIn = (email: string, password: string) => post('/auth/login', { email, password })
  const cookieOf = (res: Awaited<ReturnType<typeof post>>) =>
    String(res.headers['set-cookie']).split(';')[0]!
  const account = { password: OLD, timezone: 'UTC' }

  const first = await post('/auth/register', { ...account, email: 'admin@example.com' })
  const admin = {
    id: userId.parse(first.json().id),
    email: 'admin@example.com',
    cookie: cookieOf(first),
  }
  const made = async (email: string, role = 'member') => {
    const res = await post('/admin/users', { ...account, email, role }, admin.cookie)
    const cookie = cookieOf(await signIn(email, OLD))
    return { id: userId.parse(res.json().id), email, cookie }
  }
  const owen = await made('owen@example.com')
  const mei = await made('mei@example.com')

  const makeLink = (id: string, cookie = admin.cookie) =>
    post(`/admin/users/${id}/reset-link`, undefined, cookie)
  return {
    ...ctx,
    admin,
    owen,
    mei,
    made,
    post,
    signIn,
    cookieOf,
    makeLink,
    tokenFor: async (id: string, cookie?: string): Promise<string> => {
      const res = await makeLink(id, cookie)
      expect(res.statusCode, res.body).toBe(200)
      return res.json().token
    },
    look: (token: string) => post('/auth/reset/look', { token }),
    reset: (token: string, password = NEW) => post('/auth/reset', { token, password }),
    after: (ms: number) => void (now = new Date(START.getTime() + ms)),
    patch: (id: string, payload: object) =>
      ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/users/${id}`,
        headers: { ...headers, cookie: admin.cookie },
        payload,
      }),
    disable: (id: string) =>
      ctx.db.execute(sql`update users set disabled_at = ${START.toISOString()} where id = ${id}`),
    isSignedIn: async (cookie: string) =>
      (await ctx.app.inject({ url: '/api/v1/auth/me', headers: { ...headers, cookie } }))
        .statusCode === 200,
  }
}

const LINK_OVER = {
  type: 'urn:ctws:problem:link-over',
  title: 'This link does not work any more',
  status: 404,
}

describe('POST /admin/users/:id/reset-link', () => {
  it('answers with a token for 24 hours, of which only a hash is kept', async () => {
    const t = await setup()
    const res = await t.makeLink(t.owen.id)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({
      token: expect.stringMatching(/^[\w-]{43}$/),
      expiresAt: new Date(START.getTime() + DAY).toISOString(),
    })
    const rows = await everything(t)
    expect(rows.password_resets).toHaveLength(1)
    expect(JSON.parse(rows.password_resets![0]!)).toMatchObject({
      user_id: t.owen.id,
      made_by_id: t.admin.id,
      used_at: null,
    })
    expect(JSON.stringify(rows)).not.toContain(res.json().token)
  })

  it('is for an admin only', async () => {
    const t = await setup()
    const res = await t.makeLink(t.owen.id, t.owen.cookie)
    expect(res.statusCode).toBe(403)
    expect(res.json().type).toBe('urn:ctws:problem:admin-required')
    expect((await t.post(`/admin/users/${t.owen.id}/reset-link`)).statusCode).toBe(401)
    expect((await everything(t)).password_resets).toBeUndefined()
  })

  it('is refused for an account that there is not', async () => {
    const t = await setup()
    const res = await t.makeLink('01931b9c-5d7e-7c3a-8f2e-1a2b3c4d5e6f')
    expect(res.json()).toMatchObject({ status: 404, detail: 'User not found' })
  })

  it('leaves one link that works, also when two are made at once', async () => {
    const t = await setup()
    for (let round = 0; round < 5; round++) {
      const tokens = await Promise.all([t.tokenFor(t.owen.id), t.tokenFor(t.owen.id)])
      const looks = await Promise.all(tokens.map(t.look))
      expect(looks.map((r) => r.statusCode).sort(), `round ${round}`).toEqual([204, 404])
    }
  })

  it('signs nobody out, and does not end the link of another account', async () => {
    const t = await setup()
    const owens = await t.tokenFor(t.owen.id)
    await t.tokenFor(t.mei.id)
    expect(await t.isSignedIn(t.owen.cookie)).toBe(true)
    expect((await t.look(owens)).statusCode).toBe(204)
  })
})

describe('POST /auth/reset', () => {
  it('sets the new password, and the old one is refused', async () => {
    const t = await setup()
    const res = await t.reset(await t.tokenFor(t.owen.id))
    expect(res.statusCode, res.body).toBe(204)
    expect((await t.signIn(t.owen.email, OLD)).statusCode).toBe(401)
    const signedIn = await t.signIn(t.owen.email, NEW)
    expect(signedIn.statusCode).toBe(200)
    const me = await t.app.inject({
      url: '/api/v1/auth/me',
      headers: { ...headers, cookie: t.cookieOf(signedIn) },
    })
    expect(me.json().passwordChangedAt).toBe(START.toISOString())
    expect((await t.signIn(t.mei.email, OLD)).statusCode).toBe(200)
  })

  it('ends every session of that account and no other, and makes none', async () => {
    const t = await setup()
    const elsewhere = t.cookieOf(await t.signIn(t.owen.email, OLD))
    const token = await t.tokenFor(t.owen.id)
    const res = await t.post('/auth/reset', { token, password: NEW }, t.owen.cookie)
    expect(res.statusCode, res.body).toBe(204)
    expect(res.headers['set-cookie']).toBeUndefined()
    const left = await t.db.execute(sql`select 1 from sessions where user_id = ${t.owen.id}`)
    expect(left.rows).toEqual([])
    expect(await Promise.all([t.owen.cookie, elsewhere].map(t.isSignedIn))).toEqual([false, false])
    expect(await Promise.all([t.admin.cookie, t.mei.cookie].map(t.isSignedIn))).toEqual([
      true,
      true,
    ])
  })

  it('signs out an admin who made it for himself, and not the one who made it for another', async () => {
    const t = await setup()
    const second = await t.made('second@example.com', 'admin')
    expect((await t.reset(await t.tokenFor(second.id))).statusCode).toBe(204)
    expect(await Promise.all([t.admin.cookie, second.cookie].map(t.isSignedIn))).toEqual([
      true,
      false,
    ])
    expect((await t.reset(await t.tokenFor(t.admin.id))).statusCode).toBe(204)
    expect(await t.isSignedIn(t.admin.cookie)).toBe(false)
  })

  it('works once of two at the same time', async () => {
    const t = await setup()
    for (let round = 0; round < 5; round++) {
      const token = await t.tokenFor(t.owen.id)
      const passwords = ['first', 'second'].map((word) => `${word} password ${round}`)
      const sent = await Promise.all(passwords.map((password) => t.reset(token, password)))
      const codes = sent.map((r) => r.statusCode)
      expect([...codes].sort(), `round ${round}`).toEqual([204, 404])
      const signIns = await Promise.all(passwords.map((p) => t.signIn(t.owen.email, p)))
      expect(signIns.map((r) => r.statusCode)).toEqual(codes.map((c) => (c === 204 ? 200 : 401)))
    }
  })

  it('works after the link was looked at ten times', async () => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    for (let n = 0; n < 10; n++) {
      const res = await t.look(token)
      expect([res.statusCode, res.body]).toEqual([204, ''])
    }
    expect((await t.reset(token)).statusCode).toBe(204)
  })

  it('takes only a password that registration takes, and the link stays', async () => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    for (const password of ['short', 'x'.repeat(1025)]) {
      expect((await t.reset(token, password)).statusCode).toBe(400)
    }
    expect((await t.reset(token)).statusCode).toBe(204)
  })

  it('leaves the password and the link as they were when the sessions cannot be ended', async () => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await t.db.execute(sql`alter table sessions rename to sessions_elsewhere`)
    expect((await t.reset(token)).statusCode).toBe(500)
    await t.db.execute(sql`alter table sessions_elsewhere rename to sessions`)
    expect((await t.signIn(t.owen.email, OLD)).statusCode).toBe(200)
    expect((await t.reset(token)).statusCode).toBe(204)
  })
})

describe('a link that does not work', () => {
  it('works for 24 hours and not a second more', async () => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    t.after(DAY - 1000)
    expect((await t.look(token)).statusCode).toBe(204)
    t.after(DAY + 1000)
    expect([await t.look(token), await t.reset(token)].map((r) => r.statusCode)).toEqual([404, 404])
  })

  it('has one answer, whatever the reason', async () => {
    const t = await setup()
    const over = await t.tokenFor(t.admin.id)
    t.after(DAY + 1000)
    const used = await t.tokenFor(t.owen.id)
    expect((await t.reset(used)).statusCode).toBe(204)
    const replaced = await t.tokenFor(t.mei.id)
    await t.tokenFor(t.mei.id)
    const gone = await t.made('gone@example.com')
    const disabled = await t.tokenFor(gone.id)
    await t.disable(gone.id)

    const tokens = { used, over, replaced, disabled, never: 'a'.repeat(43), cut: 'abc' }
    const before = await everything(t)
    for (const ask of [t.look, t.reset]) {
      for (const [why, token] of Object.entries(tokens)) {
        const res = await ask(token)
        expect(res.json(), why).toEqual(LINK_OVER)
        // All but what each token has a count of its own for, and the real clock.
        const { date: _date, 'x-ratelimit-remaining': _left, ...rest } = res.headers
        expect(rest, why).toEqual({
          'content-type': 'application/problem+json; charset=utf-8',
          'content-length': expect.any(String),
          connection: 'keep-alive',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
          'x-ratelimit-limit': '20',
          'x-ratelimit-reset': expect.any(String),
        })
      }
    }
    expect(await everything(t)).toEqual(before)
  })
})

describe('a link that was not used', () => {
  it('ends when the person changes the password', async () => {
    const t = await setup()
    const [owens, meis] = [await t.tokenFor(t.owen.id), await t.tokenFor(t.mei.id)]
    const change = (current: string) =>
      t.post('/auth/password', { current, next: NEW }, t.owen.cookie)
    expect((await change('not the password')).statusCode).toBe(403)
    expect((await t.look(owens)).statusCode).toBe(204)
    expect((await change(OLD)).statusCode).toBe(204)
    expect([await t.look(owens), await t.look(meis)].map((r) => r.statusCode)).toEqual([404, 204])
  })

  it('ends when the account is disabled, also when it is enabled again', async () => {
    const t = await setup()
    const [owens, meis] = [await t.tokenFor(t.owen.id), await t.tokenFor(t.mei.id)]
    for (const disabled of [true, false]) {
      const res = await t.patch(t.owen.id, { disabled })
      expect(res.statusCode, res.body).toBe(200)
    }
    expect([await t.look(owens), await t.look(meis)].map((r) => r.statusCode)).toEqual([404, 204])
  })
})

describe('a link that an admin made', () => {
  type T = Awaited<ReturnType<typeof setup>>
  type Admin = Awaited<ReturnType<T['made']>>

  /** What ends his access, and what gives it back: the link stays over. */
  const ENDS: [string, (t: T, admin: Admin) => Promise<unknown>][] = [
    [
      'he is disabled',
      async (t, { id }) => {
        expect((await t.patch(id, { disabled: true })).statusCode).toBe(200)
        expect((await t.patch(id, { disabled: false })).statusCode).toBe(200)
      },
    ],
    [
      'he is an admin no more',
      async (t, { id }) => {
        expect((await t.patch(id, { role: 'member' })).statusCode).toBe(200)
        expect((await t.patch(id, { role: 'admin' })).statusCode).toBe(200)
      },
    ],
    [
      'his password is reset',
      async (t, { id }) => expect((await t.reset(await t.tokenFor(id))).statusCode).toBe(204),
    ],
    [
      'he changes his password',
      async (t, { cookie }) => {
        const body = { current: OLD, next: NEW }
        expect((await t.post('/auth/password', body, cookie)).statusCode).toBe(204)
      },
    ],
  ]

  it.each(ENDS)('ends when %s, and that of another admin does not', async (_when, end) => {
    const t = await setup()
    const second = await t.made('second@example.com', 'admin')
    const his = await t.tokenFor(t.owen.id, second.cookie)
    const other = await t.tokenFor(t.mei.id)
    expect((await t.look(his)).statusCode).toBe(204)
    await end(t, second)
    expect((await t.look(his)).json()).toEqual(LINK_OVER)
    expect((await t.reset(his)).json()).toEqual(LINK_OVER)
    expect((await t.look(other)).statusCode).toBe(204)
  })

  // As one that was on its way when his access ended, and was not there yet to be deleted.
  it.each([
    ['disabled', sql`disabled_at = now()`],
    ['an admin no more', sql`role = 'member'`],
  ])('does not work while he is %s', async (_what, set) => {
    const t = await setup()
    const second = await t.made('second@example.com', 'admin')
    const his = await t.tokenFor(t.owen.id, second.cookie)
    await t.db.execute(sql`update users set ${set} where id = ${second.id}`)
    expect((await t.look(his)).json()).toEqual(LINK_OVER)
    expect((await t.reset(his)).json()).toEqual(LINK_OVER)
  })
})

/**
 * Each `late` request reads the account while the first one changes it, and goes on when that is
 * done. The first is held where it ends a session, which the test has locked.
 */
describe('what was asked with the old password while the account changes', () => {
  async function during<A, B>(
    t: Awaited<ReturnType<typeof setup>>,
    first: () => Promise<A>,
    late: () => Promise<B>,
  ): Promise<[A, B]> {
    const waiting = async () =>
      (
        await t.db.execute(sql`select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`)
      ).rows.length
    const sent = await t.db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from sessions where user_id = ${t.owen.id} for update`)
      const one = first()
      await vi.waitFor(async () => expect(await waiting()).toBe(1), 10_000)
      let isDone = false
      const other = late().finally(() => (isDone = true))
      // It waits too, or it is over already, which is what must not be.
      await vi.waitFor(async () => expect(isDone || (await waiting()) === 2).toBe(true), 10_000)
      return [one, other] as const
    })
    return Promise.all(sent)
  }

  const sessionsOf = async (t: Awaited<ReturnType<typeof setup>>) =>
    (await t.db.execute(sql`select 1 from sessions where user_id = ${t.owen.id}`)).rows.length

  it('is no sign-in, when a link sets it', async () => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    const [reset, signIn] = await during(
      t,
      () => t.reset(token),
      () => t.signIn(t.owen.email, OLD),
    )
    expect([reset.statusCode, signIn.statusCode]).toEqual([204, 401])
    expect(signIn.json().type).toBe('urn:ctws:problem:invalid-credentials')
    expect(signIn.headers['set-cookie']).toBeUndefined()
    expect(await sessionsOf(t)).toBe(0)
  })

  it('is no sign-in, when the person changes it', async () => {
    const t = await setup()
    const here = t.cookieOf(await t.signIn(t.owen.email, OLD))
    const [change, signIn] = await during(
      t,
      () => t.post('/auth/password', { current: OLD, next: NEW }, here),
      () => t.signIn(t.owen.email, OLD),
    )
    expect([change.statusCode, signIn.statusCode]).toEqual([204, 401])
    expect(await sessionsOf(t)).toBe(1)
    expect(await t.isSignedIn(here)).toBe(true)
  })

  it('is no sign-in, when the account is disabled', async () => {
    const t = await setup()
    const [patch, signIn] = await during(
      t,
      () => t.patch(t.owen.id, { disabled: true }),
      () => t.signIn(t.owen.email, OLD),
    )
    expect([patch.statusCode, signIn.statusCode]).toEqual([200, 401])
    expect(await sessionsOf(t)).toBe(0)
  })

  it('does not change the password that a link sets', async () => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    const other = { current: OLD, next: 'of somebody else' }
    const [reset, change] = await during(
      t,
      () => t.reset(token),
      () => t.post('/auth/password', other, t.owen.cookie),
    )
    expect([reset.statusCode, change.statusCode]).toEqual([204, 403])
    expect((await t.signIn(t.owen.email, other.next)).statusCode).toBe(401)
    expect((await t.signIn(t.owen.email, NEW)).statusCode).toBe(200)
  })
})

describe('whoever tries links', () => {
  it.each(['look', 'reset'] as const)('may ask 20 times a minute: %s', async (ask) => {
    const t = await setup()
    const codes: number[] = []
    for (let n = 0; n < 21; n++) codes.push((await t[ask]('a'.repeat(43))).statusCode)
    expect(codes).toEqual([...Array(20).fill(404), 429])
    // Nothing proves who sends, so all are one sender, and the link of another waits as well.
    const token = await t.tokenFor(t.owen.id)
    expect((await t[ask](token)).statusCode).toBe(429)
    // Each of the two counts by itself.
    expect((await t[ask === 'look' ? 'reset' : 'look'](token)).statusCode).toBe(204)
  })

  it('does not keep anybody from signing in, however many links he names', async () => {
    const t = await setup({ authCeiling: 30 })
    const codes: number[] = []
    for (let n = 0; n < 60; n++) codes.push((await t.look(`guess-${n}`)).statusCode)
    expect(codes).toEqual([...Array(20).fill(404), ...Array(40).fill(429)])
    expect((await t.signIn(t.owen.email, OLD)).statusCode).toBe(200)
  })

  it.each(['look', 'reset'])('needs the header of the client: %s', async (ask) => {
    const t = await setup()
    const token = await t.tokenFor(t.owen.id)
    const res = await t.app.inject({
      method: 'POST',
      url: ask === 'look' ? '/api/v1/auth/reset/look' : '/api/v1/auth/reset',
      payload: ask === 'look' ? { token } : { token, password: NEW },
    })
    expect(res.statusCode).toBe(403)
    expect((await t.signIn(t.owen.email, OLD)).statusCode).toBe(200)
  })
})

it('leaves the token and the password in no log and no row', async () => {
  const t = await setup()
  const token = await t.tokenFor(t.owen.id)
  const lines = vi.spyOn(console, 'error').mockImplementation(() => {})
  await t.db.execute(sql`alter table password_resets rename to resets_elsewhere`)
  expect((await t.look(token)).statusCode).toBe(500)
  expect((await t.reset(token)).statusCode).toBe(500)
  expect(lines).toHaveBeenCalledTimes(2)
  await t.db.execute(sql`alter table resets_elsewhere rename to password_resets`)
  expect((await t.reset(token)).statusCode).toBe(204)
  const kept = JSON.stringify([lines.mock.calls, await everything(t)])
  expect(kept).not.toContain(token)
  expect(kept).not.toContain(NEW)
})
