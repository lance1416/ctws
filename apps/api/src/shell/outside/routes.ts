import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { NotFound } from '../../platform/errors'
import { clientHeaderOnly } from '../../platform/http/guards'
import { on, serve } from '../../platform/http/serve'
import { currentUser } from '../auth'

const PICTURES_PER_MINUTE = 60

/** Pictures in a text that lead outside, for the person who pressed to see them. */
export const outsideRoutes: FastifyPluginAsyncZod = async (app) => {
  serve(app, [
    on(
      api.outside.picture,
      async (req, reply) => {
        const asker = new AbortController()
        reply.raw.once('close', () => asker.abort())
        const webp =
          (await app.pictures?.(req.query.url, {
            person: currentUser(req).id,
            signal: asker.signal,
          })) ?? null
        // Every failure is the same, or the answers would tell what is on the server's network.
        if (!webp) throw new NotFound('Picture')
        // Kept for a day by this person's own browser, and nowhere else.
        return reply.header('cache-control', 'private, max-age=86400').type('image/webp').send(webp)
      },
      {
        // A text can hold this very address as a picture, and the browser would ask for it with no
        // press. An <img> cannot send the header.
        onRequest: clientHeaderOnly,
        config: {
          rateLimit: {
            max: PICTURES_PER_MINUTE,
            keyGenerator: (req) => `user:${currentUser(req).id}`,
          },
        },
      },
    ),
  ])
}
