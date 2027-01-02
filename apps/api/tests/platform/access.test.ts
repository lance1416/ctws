import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalJWKSet, SignJWT, UnsecuredJWT } from 'jose'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUDIENCE,
  claims,
  DOMAIN,
  keyPair,
  lines,
  NOW,
  type Pair,
  SECONDS,
  sent,
  token,
} from '../helpers/access'
import { withApp } from '../helpers/app'

/** The server lets in only who came through Cloudflare Access, whatever way the request took. */

const HEALTH = '/api/v1/health'
const HTML = { accept: 'text/html,*/*;q=0.8' }

let first: Pair
let second: Pair
let stranger: Pair
beforeAll(async () => {
  ;[first, second, stranger] = await Promise.all([
    keyPair('first'),
    keyPair('second'),
    // Says it is the key that Cloudflare uses, and is not.
    keyPair('first'),
  ])
})

let warned: ReturnType<typeof vi.spyOn>
let erred: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  erred = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())
describe('with Access in front', () => {
  let ctx: Awaited<ReturnType<typeof withApp>>
  let dist: string
  let now = NOW
  let trouble: Error | undefined

  beforeAll(async () => {
    dist = mkdtempSync(join(tmpdir(), 'ctws-access-'))
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>shell</title>')
    mkdirSync(join(dist, 'assets'))
    writeFileSync(join(dist, 'assets', 'app.js'), 'console.log("app")')
    ctx = await withApp(
      { webDist: dist, access: { teamDomain: DOMAIN, audience: AUDIENCE } },
      {
        clock: () => now,
        accessKeys: (domain) => {
          expect(domain).toBe(DOMAIN)
          const keys = createLocalJWKSet({ keys: [first.jwk, second.jwk] })
          return async (header, jws) => {
            if (trouble) throw trouble
            return keys(header, jws)
          }
        },
      },
    )
    await ctx.app.listen({ port: 0, host: '127.0.0.1' })
  }, 120_000)
  // A minute further each time, so each test meets a log that has said nothing lately.
  beforeEach(() => {
    now = new Date(now.getTime() + 61_000)
    trouble = undefined
  })
  afterAll(async () => {
    await ctx?.stop()
    rmSync(dist, { recursive: true, force: true })
  })

  const get = (url: string, headers: Record<string, string> = {}) =>
    ctx.app.inject({ method: 'GET', url, headers })

  /** The status of a request on a real connection, its address and headers exactly as given. */
  const asSent = (path: string, ...tokens: string[]) =>
    new Promise<number | undefined>((done, fail) => {
      const { port } = ctx.app.server.address() as AddressInfo
      const headers = ['host', 'ctws.example.com']
      for (const value of tokens) headers.push('Cf-Access-Jwt-Assertion', value)
      request({ port, host: '127.0.0.1', path, headers, agent: false }, (res) => {
        res.resume()
        done(res.statusCode)
      })
        .on('error', fail)
        .end()
    })

  async function refusedEverywhere(headers: Record<string, string>) {
    for (const url of ['/', '/notes/1', '/assets/app.js', '/api/v1/auth/me', '/api/v1/nowhere']) {
      const res = await get(url, { ...HTML, ...headers })
      expect(res.statusCode, url).toBe(403)
      expect(res.headers['content-type']).toContain('application/problem+json')
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.json()).toEqual({
        type: 'urn:ctws:problem:access-required',
        title: 'Sign in to Cloudflare Access first',
        status: 403,
      })
    }
  }

  it('answers as ever with a valid token, and asks for the sign-in of CTWS', async () => {
    const headers = sent(await token(first), HTML)
    expect((await get('/', headers)).body).toContain('shell')
    expect((await get('/notes/1', headers)).statusCode).toBe(200)
    expect((await get('/assets/app.js', headers)).statusCode).toBe(200)
    expect((await get('/api/v1/nowhere', headers)).statusCode).toBe(404)
    expect((await get('/api/v1/auth/me', headers)).statusCode).toBe(401)
    expect(warned).not.toHaveBeenCalled()
  })

  const wrong: [string, string, () => Promise<string> | string][] = [
    ['another audience', 'audience', () => token(first, { aud: ['b2'.repeat(32)] })],
    ['no audience', 'audience', () => token(first, { aud: undefined })],
    ['another issuer', 'issuer', () => token(first, { iss: 'https://x.cloudflareaccess.com' })],
    ['no issuer', 'issuer', () => token(first, { iss: undefined })],
    ['an end that is past', 'end', () => token(first, { exp: SECONDS - 60 })],
    ['no end', 'end', () => token(first, { exp: undefined })],
    ['a start to come', 'start', () => token(first, { nbf: SECONDS + 86_400 })],
    ['no signature', 'form', () => new UnsecuredJWT(claims()).encode()],
    ['no signature but a false one', 'algorithm', () => `${new UnsecuredJWT(claims()).encode()}AA`],
    [
      'another algorithm of the same key',
      'algorithm',
      () =>
        new SignJWT(claims()).setProtectedHeader({ alg: 'HS256', kid: 'first' }).sign(
          // What a server mixes up when it takes the public key for a shared secret.
          new TextEncoder().encode(JSON.stringify(first.jwk)),
        ),
    ],
    ['a key with the right name that is not it', 'signature', () => token(stranger)],
    ['a key that is not known', 'key', () => token(stranger, {}, 'nobody')],
    ['words that are no token', 'form', () => 'Bearer something'],
    ['nothing in it', 'form', () => ''],
    ['two tokens', 'form', async () => `${await token(first)}, ${await token(first)}`],
  ]
  it.each(wrong)('refuses a token with %s', async (_what, reason, make) => {
    const jwt = await make()
    await refusedEverywhere(sent(jwt))
    const said = lines(warned)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({
      time: now.toISOString(),
      level: 'warn',
      work: 'access',
      refused: reason,
    })
  })

  it('refuses a token that was changed after it was signed', async () => {
    const [head, , signature] = (await token(first)).split('.')
    const body = Buffer.from(JSON.stringify(claims({ email: 'x@example.com' }))).toString(
      'base64url',
    )
    await refusedEverywhere(sent(`${head}.${body}.${signature}`))
  })

  it('reads the header and not the cookie', async () => {
    await refusedEverywhere({})
    await refusedEverywhere({ cookie: `CF_Authorization=${await token(first)}` })
  })

  it('refuses each method, the preflight of another site too', async () => {
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      for (const url of [HEALTH, '/', '/api/v1/auth/login']) {
        const res = await ctx.app.inject({ method, url, headers: { 'x-ctws-client': 'web' } })
        expect(res.statusCode, `${method} ${url}`).toBe(403)
      }
    }
  })

  it('lets the health check in without a token, and no other spelling of it', async () => {
    expect((await get(HEALTH)).json()).toMatchObject({ status: 'ok' })
    expect(await asSent(HEALTH)).toBe(200)
    for (const url of [
      `${HEALTH}?`,
      `${HEALTH}?a=1`,
      `${HEALTH}/`,
      `/${HEALTH}`,
      `${HEALTH}/../auth/me`,
      `${HEALTH};a`,
      `${HEALTH}#a`,
      `http://127.0.0.1${HEALTH}`,
      '/api/v1//health',
      '/api/v1/%68ealth',
      '/API/v1/health',
      '/api/v1/healthz',
      '/api/v1/openapi.json',
    ]) {
      expect(await asSent(url), url).toBe(403)
    }
  })

  it('says nothing of the server to an address that cannot be read', async () => {
    const res = await get('/api/v1/%zz')
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ type: 'about:blank', title: 'Bad Request' })
  })

  it('allows for clocks that are some seconds apart, and for no more', async () => {
    const at = now.getTime() / 1000
    const status = async (over: Record<string, unknown>) =>
      (await get('/', sent(await token(first, over), HTML))).statusCode
    expect(await status({ nbf: at + 20 })).toBe(200)
    expect(await status({ nbf: at + 40 })).toBe(403)
    expect(await status({ exp: at - 20 })).toBe(200)
    expect(await status({ exp: at - 40 })).toBe(403)
  })

  it('refuses for the time being when the keys cannot be had', async () => {
    trouble = new TypeError('fetch failed')
    for (const url of ['/', '/assets/app.js', '/api/v1/auth/me']) {
      const res = await get(url, sent(await token(first), HTML))
      expect(res.statusCode, url).toBe(503)
      expect(res.headers['retry-after']).toBe('5')
      expect(res.headers['cache-control']).toBe('no-store')
    }
    expect(lines(erred)).toMatchObject([{ work: 'access check', cause: { name: 'TypeError' } }])
    expect((await get(HEALTH)).statusCode).toBe(200)
    // A request with no token is refused as ever.
    expect((await get('/')).statusCode).toBe(403)
  })

  it('says a reason once a minute, how often it was met, and never the token', async () => {
    const jwt = await token(first, { aud: ['other'] })
    for (let i = 0; i < 4; i++) await get('/', sent(jwt))
    now = new Date(now.getTime() + 61_000)
    await get('/', sent(jwt))
    expect(lines(warned)).toMatchObject([{ refused: 'audience' }, { refused: 'audience', more: 3 }])
    const said = JSON.stringify([...warned.mock.calls, ...erred.mock.calls])
    for (const part of [...jwt.split('.'), 'lan@example.com']) expect(said).not.toContain(part)
  })

  it('refuses two headers, and one too long, on a real connection', async () => {
    const jwt = await token(first)
    expect(await asSent('/assets/app.js', jwt)).toBe(200)
    expect(await asSent('/assets/app.js', jwt, jwt)).toBe(403)
    expect(await asSent('/assets/app.js', 'a.b.c', jwt)).toBe(403)
    expect(await asSent('/assets/app.js', await token(first, { more: 'x'.repeat(30_000) }))).toBe(
      431,
    )
  })
})

describe('without the settings of Access', () => {
  it('answers as before, and asks nobody', async () => {
    const asked = vi.spyOn(globalThis, 'fetch')
    const ctx = await withApp()
    try {
      expect((await ctx.app.inject({ url: '/api/v1/auth/me' })).statusCode).toBe(401)
      const odd = { 'cf-access-jwt-assertion': 'nonsense' }
      expect((await ctx.app.inject({ url: HEALTH, headers: odd })).statusCode).toBe(200)
      expect((await ctx.app.inject({ url: '/nowhere', headers: odd })).statusCode).toBe(404)
      expect(asked).not.toHaveBeenCalled()
    } finally {
      await ctx.stop()
    }
  })
})
