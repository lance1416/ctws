import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { slowToLeave } from '../../../tests/helpers/leaving'
import { handleError } from './errors'
import { ceiling, clientHeaderOnly, registerGuards } from './guards'

/**
 * A refusal ends the request, also when the answer is some time in leaving and when the client does
 * not wait for it: what the route does must not happen behind it.
 */
describe('a refusal that is slow to leave', () => {
  const apps: FastifyInstance[] = []
  afterEach(async () => {
    vi.restoreAllMocks()
    for (const app of apps.splice(0)) await app.close()
  })

  async function slowApp() {
    const app = Fastify()
    apps.push(app)
    app.decorate('clock', () => new Date('2027-01-02T09:00:00Z'))
    app.setErrorHandler(handleError)
    const leave = slowToLeave(app)
    await registerGuards(app)
    const ran: string[] = []
    const handler = async () => {
      ran.push('handler')
      return 'done'
    }
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    /** Nothing may run for a client that does not wait for its refusal, and nothing be logged. */
    const refusesWhoLeaves = async (...request: Parameters<typeof leave>) => {
      await leave(...request)
      expect(ran.splice(0)).toEqual([])
      expect(logged).not.toHaveBeenCalled()
    }
    /** The status of the answer, and what ran until well after it. */
    const ask = async (request: InjectOptions) => {
      const { statusCode } = await app.inject(request)
      await new Promise((done) => setTimeout(done, 80))
      return [statusCode, ...ran.splice(0)]
    }
    return { app, handler, ask, refusesWhoLeaves }
  }
  const headers = { 'x-ctws-client': 'web' }

  it('for a write without the header of the client', async () => {
    const { app, handler, ask, refusesWhoLeaves } = await slowApp()
    app.post('/', handler)
    expect(await ask({ method: 'POST', url: '/' })).toEqual([403])
    expect(await ask({ method: 'POST', url: '/', headers })).toEqual([200, 'handler'])
    await refusesWhoLeaves('POST')
  })

  it('for a read that needs that header', async () => {
    const { app, handler, ask, refusesWhoLeaves } = await slowApp()
    app.get('/', { onRequest: clientHeaderOnly }, handler)
    expect(await ask({ url: '/' })).toEqual([403])
    await refusesWhoLeaves('GET')
    expect(await ask({ url: '/', headers })).toEqual([200, 'handler'])
  })

  it.each(['\0', '\ud800'])('for text that cannot be kept, %j', async (text) => {
    const { app, handler, ask, refusesWhoLeaves } = await slowApp()
    app.post('/', handler)
    const payload = { text }
    expect(await ask({ method: 'POST', url: '/', headers, payload })).toEqual([400])
    const json = { ...headers, 'content-type': 'application/json' }
    await refusesWhoLeaves('POST', json, JSON.stringify(payload))
  })

  it('for one request too many', async () => {
    const { app, handler, ask, refusesWhoLeaves } = await slowApp()
    const onRequest = ceiling(app, { max: 1, windowMs: 60_000, detail: 'Too many' })
    app.get('/', { onRequest }, handler)
    app.post('/', { onRequest }, handler)
    expect(await ask({ url: '/' })).toEqual([200, 'handler'])
    expect(await ask({ url: '/' })).toEqual([429])
    expect(await ask({ method: 'POST', url: '/', headers })).toEqual([429])
    await refusesWhoLeaves('POST', headers)
    const res = await app.inject({ url: '/' })
    expect(res.headers['retry-after']).toBe('60')
    expect(res.headers['content-type']).toContain('application/problem+json')
    expect(res.json()).toMatchObject({ type: 'about:blank', status: 429, detail: 'Too many' })
  })
})
