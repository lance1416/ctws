import Fastify from 'fastify'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { expect, it } from 'vitest'
import { outsideRoutes } from './routes'

it('sends the whole picture, also when the answer is slow to leave', async () => {
  const webp = Buffer.from('a picture')
  const app = Fastify()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.decorate('pictures', async () => webp)
  app.addHook('onRequest', async (req) => {
    req.user = { id: 'someone' } as unknown as typeof req.user
    req.isOwner = true
  })
  // The first answer that is sent is slow; one sent over it would overtake it.
  let sends = 0
  app.addHook('onSend', async () => {
    sends += 1
    if (sends === 1) await new Promise((done) => setTimeout(done, 20))
  })
  await app.register(outsideRoutes, { prefix: '/api/v1' })

  const res = await app.inject({
    url: '/api/v1/outside-picture?url=https%3A%2F%2Fexample.com%2Fa.png',
    headers: { 'x-ctws-client': 'web' },
  })
  expect(res.statusCode).toBe(200)
  expect(res.headers['content-type']).toBe('image/webp')
  expect(res.rawPayload).toEqual(webp)
  expect(sends).toBe(1)
  await app.close()
})
