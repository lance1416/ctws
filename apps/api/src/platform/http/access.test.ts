import Fastify from 'fastify'
import { createLocalJWKSet } from 'jose'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUDIENCE,
  DOMAIN,
  keyPair,
  lines,
  NOW,
  type Pair,
  sent,
  token,
} from '../../../tests/helpers/access'
import { cloudflareKeys, requireAccess } from './access'
import { handleError } from './errors'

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

let erred: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  erred = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())
describe('who came in', () => {
  it('is the address in the token, and nobody for a service token', async () => {
    const app = Fastify()
    app.decorate('clock', () => NOW)
    requireAccess(app, { teamDomain: DOMAIN, audience: AUDIENCE }, () =>
      createLocalJWKSet({ keys: [first.jwk] }),
    )
    app.get('/who', async (req) => ({ who: req.accessEmail }))
    const who = async (over = {}) =>
      (await app.inject({ url: '/who', headers: sent(await token(first, over)) })).json()
    expect(await who()).toEqual({ who: 'lan@example.com' })
    expect(
      await who({ email: undefined, nbf: undefined, sub: '', common_name: 'a.access' }),
    ).toEqual({ who: null })
    expect(await who({ email: 7 })).toEqual({ who: null })
    await app.close()
  })
})

describe('the keys of Cloudflare', () => {
  let now: number
  let asked: string[]
  let answer: () => Promise<Response>
  const publish = (...pairs: Pair[]) => {
    answer = async () => Response.json({ keys: pairs.map((pair) => pair.jwk) })
  }
  const down = () => {
    answer = async () => {
      throw new TypeError('fetch failed')
    }
  }
  const later = (seconds: number) => (now += seconds * 1000)
  /** An app behind the keys as they are read; `come` is the status for who signs with `pair`. */
  const open = () => {
    const ask = (async (url: string) => {
      asked.push(url)
      return answer()
    }) as unknown as typeof fetch
    const clock = () => new Date(now)
    const app = Fastify()
    app.decorate('clock', clock)
    app.setErrorHandler(handleError)
    requireAccess(app, { teamDomain: DOMAIN, audience: AUDIENCE }, cloudflareKeys(clock, ask))
    app.get('/', async () => 'in')
    return async (pair: Pair, kid = pair.kid) => {
      const at = now / 1000
      const jwt = await token(pair, { nbf: at, exp: at + 60 }, kid)
      return (await app.inject({ url: '/', headers: sent(jwt) })).statusCode
    }
  }

  beforeEach(() => {
    now = NOW.getTime()
    asked = []
    publish(first)
  })

  it('are read once, from the team domain, for many requests', async () => {
    const come = open()
    expect(await Promise.all(Array.from({ length: 20 }, () => come(first)))).toEqual(
      Array(20).fill(200),
    )
    expect(asked).toEqual([`https://${DOMAIN}/cdn-cgi/access/certs`])
  })

  it('are read again for a key that is new, and the old one goes on while it is there', async () => {
    const come = open()
    expect(await come(first)).toBe(200)
    publish(second, first)
    later(31)
    expect(await come(second)).toBe(200)
    expect(await come(first)).toBe(200)
    expect(asked).toHaveLength(2)
  })

  it('are not asked for again with each false token', async () => {
    const come = open()
    await come(first)
    for (let i = 0; i < 50; i++) expect(await come(stranger, `false-${i}`)).toBe(403)
    expect(asked).toHaveLength(1)
    later(31)
    await Promise.all(Array.from({ length: 50 }, (_, i) => come(stranger, `false-${i}`)))
    expect(asked).toHaveLength(2)
    // Nor while the readings fail.
    down()
    later(31)
    for (let i = 0; i < 50; i++) expect(await come(stranger, `false-${i}`)).toBe(403)
    expect(asked).toHaveLength(3)
    expect(await come(first)).toBe(200)
  })

  it('no longer let in a key that was withdrawn, ten minutes later at most', async () => {
    publish(first, second)
    const come = open()
    expect(await come(first)).toBe(200)
    publish(second)
    later(599)
    expect(await come(first)).toBe(200)
    later(1)
    expect(await come(first)).toBe(403)
    expect(await come(second)).toBe(200)
  })

  it.each<[string, () => Promise<Response>]>([
    ['there is no way to Cloudflare', () => Promise.reject(new TypeError('fetch failed'))],
    ['it answers with an error', async () => new Response('', { status: 500 })],
    ['it answers with a page', async () => new Response('<html>')],
    ['it answers with something else', async () => Response.json({ hello: 1 })],
    ['it answers with no keys', async () => Response.json({ keys: [] })],
  ])('go on when %s, and with none kept nobody comes in', async (_what, bad) => {
    const come = open()
    expect(await come(first)).toBe(200)
    answer = bad
    for (let i = 0; i < 5; i++) {
      later(3600)
      expect(await come(first)).toBe(200)
    }
    expect(asked).toHaveLength(6)

    asked = []
    const closed = open()
    for (let i = 0; i < 20; i++) expect(await closed(first)).toBe(503)
    expect(asked).toHaveLength(1)
    publish(first)
    later(5)
    expect(await closed(first)).toBe(200)
    expect(asked).toHaveLength(2)
  })

  it('are not asked for a second time while an answer is awaited', async () => {
    let arrive = (_: Response) => {}
    answer = () => new Promise((done) => (arrive = done))
    const come = open()
    const early = come(first)
    later(6)
    const late = come(first)
    await new Promise((done) => setTimeout(done, 50))
    expect(asked).toHaveLength(1)
    arrive(Response.json({ keys: [first.jwk] }))
    expect(await Promise.all([early, late])).toEqual([200, 200])
  })

  it('say once why they cannot be read', async () => {
    answer = async () => new Response('', { status: 404 })
    const come = open()
    for (let i = 0; i < 5; i++) {
      await come(first)
      later(6)
    }
    expect(asked.length).toBeGreaterThan(3)
    expect(lines(erred)).toMatchObject([
      { work: 'access keys', cause: { name: 'KeysUnreadError', code: 'HTTP_404' } },
    ])
  })

  it('are read again when the system clock was set back', async () => {
    down()
    const come = open()
    expect(await come(first)).toBe(503)
    later(-20 * 60)
    publish(first)
    expect(await come(first)).toBe(200)
    expect(asked).toHaveLength(2)
  })
})
