import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import sharp from 'sharp'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PICTURE_MAX_BYTES, outsidePictures } from './pictures'

/**
 * One picture from an address someone else wrote. The test servers run on this machine, which the
 * real guard refuses, and on ports of their own: so these tests say what may be reached.
 */

/** Names that only these tests know, and where they lead. */
const NAMES: Record<string, { address: string; family: 4 | 6 }> = {
  'public.example': { address: '127.0.0.1', family: 4 },
  'inside.example': { address: '::1', family: 6 },
}
vi.mock('node:dns', async (original) => {
  const dns = await original<typeof import('node:dns')>()
  type Found = (err: null, all: { address: string; family: number }[]) => void
  return {
    ...dns,
    lookup: (host: string, _options: unknown, found: Found) => found(null, [NAMES[host]!]),
  }
})

const servers: Server[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections()
    await new Promise((done) => s.close(done))
  }
})

type Answer = (req: IncomingMessage, res: ServerResponse) => void
async function site(answer: Answer) {
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(req.url ?? '')
    answer(req, res)
  })
  servers.push(server)
  await new Promise<void>((ready) => server.listen(0, '::', ready))
  return { port: (server.address() as AddressInfo).port, hits }
}

let png: Buffer
beforeAll(async () => {
  png = await sharp({ create: { width: 1600, height: 800, channels: 3, background: '#c00' } })
    .png()
    .toBuffer()
})
const picture: Answer = (_req, res) => res.writeHead(200, { 'content-type': 'image/png' }).end(png)
const redirect =
  (location: string, next: Answer): Answer =>
  (req, res) =>
    req.url === '/go' ? res.writeHead(302, { location }).end() : next(req, res)

/** As the real one, but 127.0.0.1 is the public address, and any port will do. */
const allow = (ip: string) => ip === '127.0.0.1'
const here = { allow, allowPort: () => true }
const asker = (person = 'Mira', asked = new AbortController()) => ({ person, signal: asked.signal })
const fetched = (url: string, opts: Parameters<typeof outsidePictures>[0] = here) =>
  outsidePictures(opts)(url, asker())

describe('a picture from outside', () => {
  it('is made anew as WebP, no wider than it is shown', async () => {
    const { port } = await site(picture)
    const webp = await fetched(`http://public.example:${port}/a.png`)
    expect(await sharp(webp!).metadata()).toMatchObject({ format: 'webp', width: 1200 })
  })

  it('is not asked for at a name that leads inside', async () => {
    const { port, hits } = await site(picture)
    expect(await fetched(`http://inside.example:${port}/a.png`)).toBeNull()
    expect(hits).toEqual([])
    // The name does lead there: only the guard was in the way.
    const all = { ...here, allow: () => true }
    expect(await fetched(`http://inside.example:${port}/a.png`, all)).not.toBeNull()
  })

  it.each(['http://[::1]', 'http://inside.example'])(
    'is not followed to %s, where a redirect leads',
    async (inside) => {
      const { port, hits } = await site((req, res) =>
        redirect(`${inside}:${port}/a.png`, picture)(req, res),
      )
      expect(await fetched(`http://public.example:${port}/go`)).toBeNull()
      expect(hits).toEqual(['/go'])
      const all = { ...here, allow: () => true }
      expect(await fetched(`http://public.example:${port}/go`, all)).not.toBeNull()
    },
  )

  it.each(['http://[', 'http://a:99999/', '//'])(
    'is given up where a redirect leads to %s, which is no address',
    async (nowhere) => {
      const { port, hits } = await site(redirect(nowhere, picture))
      expect(await fetched(`http://public.example:${port}/go`)).toBeNull()
      expect(hits).toEqual(['/go'])
    },
  )

  it('is asked for on the ports of the web alone, after a redirect too', async () => {
    const { port, hits } = await site(picture)
    expect(await fetched(`http://public.example:${port}/a.png`, { allow })).toBeNull()
    expect(hits).toEqual([])
    const first = await site(redirect(`http://public.example:${port}/a.png`, picture))
    const onlyFirst = { allow, allowPort: (p: string) => p === String(first.port) }
    expect(await fetched(`http://public.example:${first.port}/go`, onlyFirst)).toBeNull()
    expect(first.hits).toEqual(['/go'])
    expect(hits).toEqual([])
  })

  it('is given up when it comes too slowly', async () => {
    const { port } = await site((_req, res) => {
      res.writeHead(200, { 'content-type': 'image/png' })
      const drip = setInterval(() => res.write('.'), 20)
      res.on('close', () => clearInterval(drip))
    })
    const slow = { ...here, timeoutMs: 200 }
    expect(await fetched(`http://public.example:${port}/a.png`, slow)).toBeNull()
  })

  it('is refused when it is larger than it may be, or than it says', async () => {
    const noise = Buffer.alloc(PICTURE_MAX_BYTES + 1)
    // A whole picture first: cut at the limit it would still be read.
    const big = Buffer.concat([png, noise])
    const answers: Record<string, Answer> = {
      says: (_req, res) => {
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': big.length }).end(big)
      },
      silent: (_req, res) => {
        res.writeHead(200, { 'content-type': 'image/png' })
        res.write(png)
        res.end(noise)
      },
      lies: (_req, res) => {
        res.socket!.end(
          Buffer.concat([
            Buffer.from('HTTP/1.1 200 OK\r\ncontent-type: image/png\r\ncontent-length: 64\r\n\r\n'),
            png,
          ]),
        )
      },
    }
    for (const [how, answer] of Object.entries(answers)) {
      const { port, hits } = await site(answer)
      expect(await fetched(`http://public.example:${port}/a.png`), how).toBeNull()
      expect(hits, how).toHaveLength(1)
    }
  })

  it.each([
    ['a page', 'text/html', '<p>hello</p>'],
    ['a page that says it is a picture', 'image/png', '<script>alert(1)</script>'],
    [
      'an SVG, which can hold a script',
      'image/svg+xml',
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    ],
  ])('is refused when it is %s', async (_what, type, body) => {
    const { port } = await site((_req, res) =>
      res.writeHead(200, { 'content-type': type }).end(body),
    )
    expect(await fetched(`http://public.example:${port}/a.png`)).toBeNull()
  })

  it('is never asked for at an address that is not of the web', async () => {
    for (const url of [
      '',
      'x',
      'file:///etc/passwd',
      'data:image/png;base64,AA',
      'http://u:p@public.example/',
    ])
      expect(await fetched(url), url).toBeNull()
  })

  it('leaves two of the four places to others, however many one person asks for', async () => {
    const held: ServerResponse[] = []
    const { port, hits } = await site((req, res) => {
      if (req.url!.startsWith('/slow')) held.push(res)
      else picture(req, res)
    })
    const get = outsidePictures(here)
    const address = (path: string) => `http://public.example:${port}/${path}`
    const gone = new AbortController()
    const slow = [1, 2, 3, 4, 5].map((n) => get(address(`slow${n}`), asker('Mira', gone)))
    await expect.poll(() => hits).toEqual(['/slow1', '/slow2'])
    expect(await get(address('a.png'), asker('Sam'))).not.toBeNull()
    expect(hits).toEqual(['/slow1', '/slow2', '/a.png'])
    // One that ends makes room for the next of the same person.
    picture(undefined as never, held[0]!)
    expect(await slow[0]).not.toBeNull()
    await expect.poll(() => hits.at(-1)).toBe('/slow3')
    gone.abort()
    await Promise.all(slow)
    expect(await get(address('b.png'), asker('Mira'))).not.toBeNull()
  })

  it('waits for one of four places, which one given up makes free', async () => {
    const held: ServerResponse[] = []
    const { port, hits } = await site((_req, res) => void held.push(res))
    const get = outsidePictures(here)
    const asks = Array.from({ length: 7 }, (_, i) => {
      const asked = new AbortController()
      const answer = get(`http://public.example:${port}/${i}`, asker(`person ${i}`, asked))
      return { give: () => asked.abort(), answer }
    })
    await expect.poll(() => hits.length).toBe(4)
    // The fifth goes while it waits, so its turn is never taken; the first while it is fetched.
    asks[4]!.give()
    expect(await asks[4]!.answer).toBeNull()
    asks[0]!.give()
    expect(await asks[0]!.answer).toBeNull()
    await expect.poll(() => hits).toEqual(['/0', '/1', '/2', '/3', '/5'])
    // And one that ends makes its place free as well.
    picture(undefined as never, held[1]!)
    expect(await asks[1]!.answer).not.toBeNull()
    await expect.poll(() => hits.at(-1)).toBe('/6')
    for (const { give, answer } of asks) {
      give()
      await answer
    }
  })
})
