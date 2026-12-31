import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser } from '../auth/authenticated'
import { emptyDeletions } from './forget'
import { listDeletions } from './list'
import { deleteForEver, restoreDeletion, type Restorables } from './restore'

export const deletionRoutes: FastifyPluginAsyncZod<{ kinds: Restorables }> = async (
  app,
  { kinds },
) => {
  serve(app, [
    on(api.deletions.list, async (req) => {
      const { workspaceId, timezone } = currentUser(req)
      return listDeletions(app.db, { workspaceId, now: app.clock(), zone: timezone }, req.query)
    }),
    on(api.deletions.restore, async (req) =>
      restoreDeletion(app.db, actorOf(req), kinds, req.params.id),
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
