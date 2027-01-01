import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { type OutsidePictures, outsidePictures } from '../../src/shell/outside'
import { secondUser, setupWith, type Harness } from '../helpers/harness'

/** A picture from outside, asked for by the person who pressed for it. */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const PICTURE = 'https://example.com/a.png'
const path = (url = PICTURE) => `/api/v1/outside-picture?url=${encodeURIComponent(url)}`

/** What was asked for, and a picture for the one address that has one. */
function some() {
  const asked: string[] = []
  const askers: string[] = []
  const pictures: OutsidePictures = async (url, { person }) => {
    asked.push(url)
    askers.push(person)
    return url === PICTURE ? Buffer.from('webp') : null
  }
  return { asked, askers, pictures }
}
const get = (ctx: Harness, url: string, headers: Record<string, string> = ctx.authed) =>
  ctx.app.inject({ method: 'GET', url, headers })

describe('a picture from outside', () => {
  it('is sent as WebP, kept by the person’s own browser only', async () => {
    const { asked, pictures } = some()
    const ctx = await setupWith(cleanups, undefined, { pictures })
    const res = await get(ctx, path())
    expect(res.statusCode).toBe(200)
    expect(res.headers).toMatchObject({
      'content-type': 'image/webp',
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
    })
    expect(res.rawPayload).toEqual(Buffer.from('webp'))
    expect(asked).toEqual([PICTURE])
  })

  it('is not fetched for an <img>, which someone else could have written', async () => {
    const { asked, pictures } = some()
    const ctx = await setupWith(cleanups, undefined, { pictures })
    // What a browser sends for one: the session, and no header of ours.
    const res = await get(ctx, path(), {
      cookie: ctx.cookie,
      accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
      'sec-fetch-dest': 'image',
      'sec-fetch-mode': 'no-cors',
      'sec-fetch-site': 'same-origin',
    })
    expect(res.statusCode).toBe(403)
    expect(asked).toEqual([])
  })

  it('is not fetched for who is not signed in', async () => {
    const { asked, pictures } = some()
    const ctx = await setupWith(cleanups, undefined, { pictures })
    expect((await get(ctx, path(), { 'x-ctws-client': 'web' })).statusCode).toBe(401)
    expect(asked).toEqual([])
  })

  it('answers every failure alike, and a server that fetches nothing too', async () => {
    const on = await setupWith(cleanups, undefined, { pictures: outsidePictures() })
    const off = await setupWith(cleanups)
    const answers = [
      await get(on, path('http://127.0.0.1/a.png')),
      await get(on, path('http://169.254.169.254/latest')),
      await get(on, path('http://8.8.8.8:22/')),
      await get(on, path('file:///etc/passwd')),
      await get(on, path('no address')),
      await get(off, path()),
    ]
    for (const res of answers) {
      expect(res.statusCode).toBe(404)
      expect(res.json()).toEqual(answers[0]!.json())
      expect(res.headers['cache-control']).toBeUndefined()
    }
  })

  it('is refused past sixty a minute, for that person alone', async () => {
    const { askers, pictures } = some()
    const ctx = await setupWith(cleanups, undefined, { pictures })
    for (let i = 0; i < 60; i++) expect((await get(ctx, path())).statusCode).toBe(200)
    expect((await get(ctx, path())).statusCode).toBe(429)
    expect((await get(await secondUser(ctx), path())).statusCode).toBe(200)
    expect(new Set(askers).size).toBe(2)
  })

  it('is given up when the person who asked has gone', async () => {
    let gone = false
    let started = () => {}
    const asked = new Promise<void>((done) => (started = done))
    const pictures: OutsidePictures = (_url, { signal }) =>
      new Promise((done) => {
        started()
        signal.addEventListener('abort', () => {
          gone = true
          done(null)
        })
      })
    const ctx = await setupWith(cleanups, undefined, { pictures })
    await ctx.app.listen({ port: 0, host: '127.0.0.1' })
    const { port } = ctx.app.server.address() as AddressInfo
    const req = request({ host: '127.0.0.1', port, path: path(), headers: ctx.authed })
    req.on('error', () => {})
    req.end()
    await asked
    expect(gone).toBe(false)
    req.destroy()
    await expect.poll(() => gone).toBe(true)
  })
})

describe('the account’s own answer', () => {
  it('says whether this server fetches them', async () => {
    const me = async (ctx: Harness) => (await get(ctx, '/api/v1/auth/me')).json()
    expect(await me(await setupWith(cleanups))).toMatchObject({ outsidePictures: false })
    const ctx = await setupWith(cleanups, undefined, { pictures: some().pictures })
    expect(await me(ctx)).toMatchObject({ outsidePictures: true, linkCards: false })
  })
})
