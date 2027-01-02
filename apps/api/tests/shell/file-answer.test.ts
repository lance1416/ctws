import fastifyCookie from '@fastify/cookie'
import Fastify from 'fastify'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { expect, it } from 'vitest'
import { authenticated } from '../../src/shell/auth'
import { photoRoutes } from '../../src/shell/files'
import { appWithUser } from '../helpers/harness'
import { memoryStore, setPhoto } from '../helpers/worlds'

it('sends a stored picture whole, also when the answer is slow to leave', async () => {
  const { store, kept } = memoryStore()
  const ctx = await appWithUser('me@example.com', { storage: store })
  const app = Fastify()
  try {
    const id = await setPhoto(ctx, '/me/avatar', 'mine')
    const [picture] = [...kept.values()]

    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)
    app.decorate('db', ctx.db)
    app.decorate('env', ctx.env)
    app.decorate('storage', store)
    app.decorate('clock', ctx.app.clock)
    await app.register(fastifyCookie)
    // The first answer that is sent is slow; one sent over it would overtake it.
    let sends = 0
    app.addHook('onSend', async () => {
      sends += 1
      if (sends === 1) await new Promise((done) => setTimeout(done, 20))
    })
    authenticated(app)
    await app.register(photoRoutes, { prefix: '/api/v1', onMissing: async () => {} })

    const res = await app.inject({ url: `/api/v1/avatars/${id}`, headers: ctx.authed })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/webp')
    expect(res.rawPayload.equals(picture!.body)).toBe(true)
    expect(sends).toBe(1)
  } finally {
    await app.close()
    await ctx.stop()
  }
})
