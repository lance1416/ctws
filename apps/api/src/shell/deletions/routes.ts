import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { actorOf } from '../auth/authenticated'
import { senderOf } from '../trace/store'
import { emptyDeletions } from './forget'
import { listDeletions } from './list'
import { deleteForEver, restoreDeletion, type Restorables } from './restore'

export const deletionRoutes: FastifyPluginAsyncZod<{ kinds: Restorables }> = async (
  app,
  { kinds },
) => {
  serve(app, [
    on(api.deletions.list, (req) => listDeletions(app.db, actorOf(req), req.query)),
    on(api.deletions.restore, async (req) =>
      restoreDeletion(app.db, actorOf(req), kinds, req.params.id, senderOf(req)),
    ),
    on(api.deletions.remove, async (req) => {
      await deleteForEver(app.db, actorOf(req), kinds, req.params.id)
    }),
    on(api.deletions.empty, async (req) => {
      const { upTo, count } = req.query
      return {
        count: await emptyDeletions(app.db, actorOf(req), { upTo: new Date(upTo), count }),
      }
    }),
  ])
}
