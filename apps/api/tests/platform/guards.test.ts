import { createLocalJWKSet } from 'jose'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { requiresCsrfHeader } from '../../src/platform/http/guards'
import { AUDIENCE, DOMAIN, keyPair, NOW, type Pair, sent, token } from '../helpers/access'
import { withApp } from '../helpers/app'
import { appWithUser, secondUser, type Harness } from '../helpers/harness'

const LOGIN_BODY = { email: 'a@b.com', password: 'whatever at all' }

describe('CSRF', () => {
  let ctx: Awaited<ReturnType<typeof withApp>>

  beforeAll(async () => {
    ctx = await withApp({ authRegistration: 'open' })
  }, 120_000)

  afterAll(async () => {
    await ctx?.stop()
  })

  it('rejects a write without the custom header', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: LOGIN_BODY,
    })
    expect(res.statusCode).toBe(403)
    expect(res.headers['content-type']).toContain('application/problem+json')
  })

  it('allows a write with the custom header', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-ctws-client': 'web' },
      payload: LOGIN_BODY,
    })
    // The credentials are wrong, but the request got past the CSRF gate.
    expect(res.statusCode).toBe(401)
  })

  it('does not require the header for reads', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
  })
})

describe('a write for an account', () => {
  let ctx: Harness

  beforeAll(async () => {
    ctx = await appWithUser()
  }, 120_000)

  afterAll(async () => {
    await ctx?.stop()
  })

  const notesOf = async (who: Harness) =>
    (
      (await ctx.app.inject({ url: '/api/v1/notes', headers: who.authed })).json() as {
        notes: { body: string }[]
      }
    ).notes.map((n) => n.body)
  const idOf = async (who: Harness) =>
    (
      (await ctx.app.inject({ url: '/api/v1/auth/me', headers: who.authed })).json() as {
        id: string
      }
    ).id
  const write = (who: Harness, account: string, body: string) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/v1/notes',
      headers: { ...who.authed, 'x-ctws-account': account },
      payload: { title: null, body },
    })

  it('is made when that account is signed in, and refused when another is', async () => {
    const other = await secondUser(ctx)
    const mine = await idOf(ctx)
    expect((await write(ctx, mine, 'Mine')).statusCode).toBe(201)
    const refused = await write(other, mine, 'Not theirs')
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toMatchObject({ type: 'urn:ctws:problem:other-account' })
    expect([await notesOf(ctx), await notesOf(other)]).toEqual([['Mine'], []])
  })
})

// Own app instance: exhausting the login bucket here must not leak a 429 into the tests above.
describe('rate limiting', () => {
  let ctx: Awaited<ReturnType<typeof withApp>>

  beforeAll(async () => {
    // A low ceiling for this instance only: the test is about the mechanism, not the shipped
    // number.
    ctx = await withApp({ authRegistration: 'open', authCeiling: 70 })
  }, 120_000)

  afterAll(async () => {
    await ctx?.stop()
  })

  it('returns 429 after too many login attempts', async () => {
    const attempt = () =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-ctws-client': 'web' },
        payload: { email: 'flood@example.com', password: 'whatever at all' },
      })

    const codes: number[] = []
    for (let i = 0; i < 25; i++) codes.push((await attempt()).statusCode)
    // The limit is 20 per minute: the first 20 are real 401s, the rest are throttled.
    expect(codes.slice(0, 20).every((c) => c === 401)).toBe(true)
    expect(codes.slice(20).every((c) => c === 429)).toBe(true)

    const refused = await attempt()
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
    expect(refused.json()).toMatchObject({
      type: 'about:blank',
      status: 429,
      title: 'Too Many Requests',
    })
  }, 60_000)

  it('buckets by EMAIL, so one account under attack does not lock out the others', async () => {
    // Behind a reverse proxy every request has the proxy's IP, so an IP-keyed bucket is one bucket
    // for everybody: a stuffing run against one account would lock everyone out.
    const attempt = (email: string) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-ctws-client': 'web' },
        payload: { email, password: 'whatever at all' },
      })

    for (let i = 0; i < 25; i++) await attempt('victim@example.com')
    expect((await attempt('victim@example.com')).statusCode).toBe(429)
    // Same IP, same minute, a different account: unaffected.
    expect((await attempt('bystander@example.com')).statusCode).toBe(401)
    // And the case matters as little as the whitespace does, or the bucket is trivially evaded.
    expect((await attempt('  VICTIM@example.com ')).statusCode).toBe(429)
  }, 60_000)

  it('still has an instance-wide ceiling, however many addresses are named', async () => {
    // Per-email buckets protect an account but not the instance: every address is its own
    // bucket, and `authenticate` runs argon2 against a dummy hash even for an address that does
    // not exist. The ceiling is a single counter with no key, so there is nothing to rotate past.
    const refusals = []
    for (let i = 0; i < 70; i++) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { 'x-ctws-client': 'web' },
        payload: { email: `spray-${i}@example.com`, password: 'whatever at all' },
      })
      if (res.statusCode === 429) refusals.push(res)
    }
    // Every address is its own email bucket, so none of these is throttled for being repeated.
    // The connection's own ceiling is what stops them, and it says when to come back.
    expect(refusals.length).toBeGreaterThan(0)
    for (const res of refusals) {
      const seconds = Number(res.headers['retry-after'])
      expect(seconds).toBeGreaterThan(0)
      expect(seconds).toBeLessThanOrEqual(60)
    }
  }, 120_000)

  it('does not rate limit the health check', async () => {
    const codes: number[] = []
    for (let i = 0; i < 25; i++) {
      codes.push((await ctx.app.inject({ method: 'GET', url: '/api/v1/health' })).statusCode)
    }
    expect(new Set(codes)).toEqual(new Set([200]))
  })
})

describe('the doors that a link opens, and the one to a new account', () => {
  type App = Awaited<ReturnType<typeof withApp>>
  const apps: App[] = []
  afterEach(async () => {
    for (const ctx of apps.splice(0)) await ctx.stop()
  })

  let pair: Pair
  beforeAll(async () => {
    pair = await keyPair('one')
  })
  async function started(env: Parameters<typeof withApp>[0] = {}) {
    const ctx = await withApp(
      { teams: true, authRegistration: 'closed', ...env },
      { clock: () => NOW, accessKeys: () => createLocalJWKSet({ keys: [pair.jwk] }) },
    )
    apps.push(ctx)
    return ctx
  }
  const behindAccess = (env = {}) =>
    started({ access: { teamDomain: DOMAIN, audience: AUDIENCE }, ...env })

  let made = 0
  /** A link or an address that nobody used before, so only who sends is counted. */
  const fresh = () => String(++made).padStart(43, 'x')
  const post = async (
    ctx: App,
    url: string,
    payload: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) =>
    (
      await ctx.app.inject({
        method: 'POST',
        url: `/api/v1${url}`,
        headers: { 'x-ctws-client': 'web', ...headers },
        payload,
      })
    ).statusCode
  const look = (ctx: App, headers?: Record<string, string>) =>
    post(ctx, '/invitations/look', { token: fresh() }, headers)
  const signIn = (ctx: App, headers?: Record<string, string>) =>
    post(
      ctx,
      '/auth/login',
      { email: `${fresh()}@example.com`, password: 'not it at all' },
      headers,
    )
  const times = async (many: number, ask: () => Promise<number>) => {
    const codes = new Set<number>()
    for (let i = 0; i < many; i++) codes.add(await ask())
    return [...codes]
  }

  const DOORS: [string, () => Record<string, unknown>][] = [
    ['/invitations/look', () => ({ token: fresh() })],
    ['/auth/reset/look', () => ({ token: fresh() })],
    ['/auth/reset', () => ({ token: fresh(), password: 'a long enough one' })],
    [
      '/auth/register',
      () => ({
        email: `${fresh()}@example.com`,
        password: 'a long enough one',
        timezone: 'UTC',
      }),
    ],
  ]

  it.each(DOORS)('%s: the 21st request of a proven sender is refused', async (url, body) => {
    const ctx = await behindAccess()
    const by = sent(await token(pair), { 'cf-connecting-ip': '203.0.113.9' })
    expect(await times(20, () => post(ctx, url, body(), by))).not.toContain(429)
    expect(await post(ctx, url, body(), by)).toBe(429)
  })

  it.each(DOORS)('%s: without a proof all have one ceiling', async (url, body) => {
    const ctx = await started({ authCeiling: 30 })
    expect(await times(30, () => post(ctx, url, body()))).not.toContain(429)
    expect(await post(ctx, url, body())).toBe(429)
    // A header that anybody can write gives no new counter.
    expect(await post(ctx, url, body(), { 'cf-connecting-ip': '203.0.113.9' })).toBe(429)
    expect(await post(ctx, url, body(), { 'x-forwarded-for': '203.0.113.9' })).toBe(429)
    // Nor does another door.
    for (const [other, its] of DOORS) expect(await post(ctx, other, its()), other).toBe(429)
  })

  it('joining has the same ceiling, whoever is signed in', async () => {
    const ctx = await started({ authRegistration: 'open', authCeiling: 30 })
    const one = await secondUser(ctx as Harness, 'one@example.com')
    const two = await secondUser(ctx as Harness)
    const join = (who: Harness) => post(ctx, '/invitations/join', { token: fresh() }, who.authed)
    // The two accounts came through one of the doors.
    expect(await times(28, () => join(one))).not.toContain(429)
    expect(await join(two)).toBe(429)
  })

  it('a refusal says the same and when to come back, whichever limit it is', async () => {
    const refusal = async (ctx: App, url: string, payload: Record<string, unknown>, by = {}) => {
      const res = await ctx.app.inject({
        method: 'POST',
        url: `/api/v1${url}`,
        headers: { 'x-ctws-client': 'web', ...by },
        payload,
      })
      expect(res.json()).toMatchObject({
        type: 'about:blank',
        status: 429,
        detail: 'Too many attempts right now. Try again in a minute.',
      })
      const seconds = Number(res.headers['retry-after'])
      expect(seconds).toBeGreaterThan(0)
      expect(seconds).toBeLessThanOrEqual(60)
    }
    const ctx = await started({ authCeiling: 30 })
    const link = { token: fresh() }
    await times(20, () => post(ctx, '/invitations/look', link))
    await refusal(ctx, '/invitations/look', link)
    await times(30, () => look(ctx))
    await refusal(ctx, '/invitations/look', { token: fresh() })

    const guarded = await behindAccess()
    const by = sent(await token(pair), { 'cf-connecting-ip': '203.0.113.9' })
    await times(20, () => look(guarded, by))
    await refusal(guarded, '/invitations/look', { token: fresh() }, by)
  })

  it('a flood on them leaves the sign-in open', async () => {
    const ctx = await started({ authCeiling: 30 })
    await times(100, () => look(ctx))
    expect(await times(30, () => signIn(ctx))).toEqual([401])
  })

  it('a flood of one proven sender leaves the sign-in open', async () => {
    const ctx = await behindAccess({ authCeiling: 30 })
    const by = sent(await token(pair), { 'cf-connecting-ip': '203.0.113.9' })
    await times(100, () => look(ctx, by))
    expect(await times(10, () => signIn(ctx, by))).toEqual([401])
    // Past that the proven ones share its ceiling.
    expect(await signIn(ctx, by)).toBe(429)
  })

  it('a change of password is counted for the account', async () => {
    const ctx = await started({ authRegistration: 'open' })
    const one = await secondUser(ctx as Harness, 'one@example.com')
    const two = await secondUser(ctx as Harness)
    const change = (who: Harness) =>
      post(ctx, '/auth/password', { current: 'not it', next: 'a long enough one' }, who.authed)
    expect(await times(20, () => change(one))).toEqual([403])
    expect(await change(one)).toBe(429)
    expect(await change(two)).toBe(403)
  })

  it('the sign-in itself counts no sender, or a stranger could shut it with 20 tries', async () => {
    const ctx = await started()
    expect(await times(60, () => signIn(ctx))).toEqual([401])
  })

  it('behind Access each sender has a counter, and the address in the log', async () => {
    const ctx = await behindAccess()
    const person = await token(pair)
    const by = (address: string, jwt = person) => sent(jwt, { 'cf-connecting-ip': address })
    expect(await times(20, () => look(ctx, by('2001:db8:1:2::1')))).not.toContain(429)
    // Another address of the same connection is the same sender.
    expect(await look(ctx, by('2001:db8:1:2:ffff::9'))).toBe(429)
    expect(await look(ctx, by('2001:db8:1:3::1'))).not.toBe(429)
    // A service token is proven as well, though it is nobody's.
    const service = await token(pair, { email: undefined, common_name: 'watch.access' })
    expect(await look(ctx, by('203.0.113.9', service))).not.toBe(429)
    expect(await look(ctx, by('2001:db8:1:2::1', service))).toBe(429)

    await signIn(ctx, by('203.0.113.9'))
    await signIn(ctx, by('203.0.113.10', service))
    await signIn(ctx, by('203.0.113.9, 203.0.113.10'))
    const { rows } = await ctx.db.execute('select address from trace_lines order by id')
    expect(rows.map((r) => r.address).sort()).toEqual(['127.0.0.1', '203.0.113.10', '203.0.113.9'])
  })

  it('behind Access a link still has a counter of its own, whoever sends', async () => {
    const ctx = await behindAccess()
    const jwt = await token(pair)
    const link = { token: fresh() }
    let sender = 0
    const ask = (one = link) =>
      post(
        ctx,
        '/invitations/look',
        one,
        sent(jwt, { 'cf-connecting-ip': `203.0.113.${++sender}` }),
      )
    expect(await times(20, ask)).not.toContain(429)
    expect(await ask()).toBe(429)
    expect(await ask({ token: fresh() })).not.toBe(429)
  })
})

describe('requiresCsrfHeader', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('does not require the header for %s', (method) => {
    expect(requiresCsrfHeader(method)).toBe(false)
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('requires the header for %s', (method) => {
    expect(requiresCsrfHeader(method)).toBe(true)
  })
})
