import Fastify, { type FastifyInstance, type InjectOptions } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { ceiling, clientHeaderOnly, registerGuards } from './guards'

/**
 * A refusal ends the request, also when the answer is some time in leaving: what the route does must
 * not happen behind it.
 */
describe('a refusal that is slow to leave', () => {
  const apps: FastifyInstance[] = []
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close()
  })

  async function slowApp() {
    const app = Fastify()
    apps.push(app)
    app.decorate('clock', () => new Date('2027-01-02T09:00:00Z'))
    app.addHook('onSend', () => new Promise<void>((done) => setTimeout(done, 20)))
    await registerGuards(app)
    const ran: string[] = []
    const handler = async () => {
      ran.push('handler')
      return 'done'
    }
    /** The status of the answer, and what ran until well after it. */
    const ask = async (request: InjectOptions) => {
      const { statusCode } = await app.inject(request)
      await new Promise((done) => setTimeout(done, 40))
      return [statusCode, ...ran.splice(0)]
    }
    return { app, handler, ask }
  }
  const headers = { 'x-ctws-client': 'web' }

  it('for a write without the header of the client', async () => {
    const { app, handler, ask } = await slowApp()
    app.post('/', handler)
    expect(await ask({ method: 'POST', url: '/' })).toEqual([403])
    expect(await ask({ method: 'POST', url: '/', headers })).toEqual([200, 'handler'])
  })

  it('for a read that needs that header', async () => {
    const { app, handler, ask } = await slowApp()
    app.get('/', { onRequest: clientHeaderOnly }, handler)
    expect(await ask({ url: '/' })).toEqual([403])
    expect(await ask({ url: '/', headers })).toEqual([200, 'handler'])
  })

  it.each(['\0', '\ud800'])('for text that cannot be kept, %j', async (text) => {
    const { app, handler, ask } = await slowApp()
    app.post('/', handler)
    const payload = { text }
    expect(await ask({ method: 'POST', url: '/', headers, payload })).toEqual([400])
  })

  it('for one request too many', async () => {
    const { app, handler, ask } = await slowApp()
    const onRequest = ceiling(app, { max: 1, windowMs: 60_000, detail: 'Too many' })
    app.get('/', { onRequest }, handler)
    app.post('/', { onRequest }, handler)
    expect(await ask({ url: '/' })).toEqual([200, 'handler'])
    expect(await ask({ url: '/' })).toEqual([429])
    expect(await ask({ method: 'POST', url: '/', headers })).toEqual([429])
  })
})
