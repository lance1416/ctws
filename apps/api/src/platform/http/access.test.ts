import { generateKeyPairSync } from 'node:crypto'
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
import { slowToLeave } from '../../../tests/helpers/leaving'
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
/** Keys that are there and that no token of Access can be checked with. */
const unusable = () => {
  const short = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey
  const curve = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey
  return [
    { ...first.jwk, use: 'enc' },
    { ...first.jwk, alg: 'RS512' },
    { ...first.jwk, n: undefined },
    { ...short.export({ format: 'jwk' }), kid: 'short', alg: 'RS256' },
    { ...curve.export({ format: 'jwk' }), kid: 'curve', alg: 'ES256' },
  ]
}

const endless = () =>
  new ReadableStream({ pull: (to) => to.enqueue(new TextEncoder().encode(' '.repeat(1024))) })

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

describe('a refusal that is slow to leave', () => {
  it.each(['GET', 'POST'] as const)('ends the request, so a %s does nothing', async (method) => {
    const app = Fastify()
    app.decorate('clock', () => NOW)
    app.setErrorHandler(handleError)
    const leave = slowToLeave(app)
    requireAccess(app, { teamDomain: DOMAIN, audience: AUDIENCE }, () => async () => {
      throw new TypeError('fetch failed')
    })
    let ran = 0
    app.route({ method, url: '/', handler: async () => `${(ran += 1)}` })
    const unread = await app.inject({ method, url: '/', headers: sent(await token(first)) })
    const without = await app.inject({ method, url: '/' })
    // The client may also go away before its answer.
    await leave(method, sent(await token(first)))
    await leave(method)
    expect([unread.statusCode, without.statusCode, ran]).toEqual([503, 403, 0])
    expect(unread.headers).toMatchObject({ 'retry-after': '5', 'cache-control': 'no-store' })
    // One line for the check that failed, not one for each request.
    expect(erred).toHaveBeenCalledTimes(1)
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

  it('no longer let in a key that was withdrawn, once they are read again after ten minutes', async () => {
    publish(first, second)
    const come = open()
    expect(await come(first)).toBe(200)
    publish(second)
    later(599)
    expect(await come(first)).toBe(200)
    later(1)
    // This one starts the reading, and does not wait for it.
    expect(await come(first)).toBe(200)
    expect(await come(first)).toBe(403)
    expect(await come(second)).toBe(200)
  })

  it.each<[string, () => Promise<Response>]>([
    ['there is no way to Cloudflare', () => Promise.reject(new TypeError('fetch failed'))],
    ['it answers with an error', async () => new Response('', { status: 500 })],
    ['it answers with a page', async () => new Response('<html>')],
    ['it answers with something else', async () => Response.json({ hello: 1 })],
    ['it answers with no keys', async () => Response.json({ keys: [] })],
    ['it has no key that signs', async () => Response.json({ keys: unusable() })],
    [
      'its answer is too long',
      async () => Response.json({ keys: [first.jwk], x: 'x'.repeat(65_536) }),
    ],
    ['its answer has no end', async () => new Response(endless())],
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

  it('go on without a wait while Cloudflare does not answer', async () => {
    const come = open()
    expect(await come(first)).toBe(200)
    answer = () => new Promise(() => {})
    later(3599)
    for (let i = 0; i < 3; i++) expect(await come(first)).toBe(200)
    expect(asked).toHaveLength(2)
  })

  it('are read before the next answer once they are an hour old', async () => {
    const come = open()
    expect(await come(first)).toBe(200)
    publish(second)
    later(3600)
    expect(await come(first)).toBe(403)
    expect(await come(second)).toBe(200)
  })

  it('go on for seven days after the last reading, and no longer', async () => {
    const come = open()
    expect(await come(first)).toBe(200)
    down()
    later(7 * 86_400 - 1)
    expect(await come(first)).toBe(200)
    later(1)
    for (let i = 0; i < 20; i++) expect(await come(first)).toBe(503)
    publish(first)
    later(5)
    expect(await come(first)).toBe(200)
  })

  it('are read before the first answer after a long rest', async () => {
    const come = open()
    expect(await come(first)).toBe(200)
    publish(second)
    later(8 * 86_400)
    expect(await come(first)).toBe(403)
    expect(await come(second)).toBe(200)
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
