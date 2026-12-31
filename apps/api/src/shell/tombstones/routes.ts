import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { currentUser } from '../auth/authenticated'
import { wayBack } from '../deletions/list'
import { getTombstone } from './store'

/** A deleted thing's old address asks here what it was. */
export const tombstoneRoutes: FastifyPluginAsyncZod = async (app) => {
  serve(app, [
    on(api.tombstones.get, async (req) => {
      const { workspaceId } = currentUser(req)
      const found = await getTombstone(app.db, workspaceId, req.params)
      if (!found) throw new NotFound('Tombstone')
      return {
        ...found,
        restore: await wayBack(app.db, { workspaceId, now: app.clock() }, req.params),
      }
    }),
  ])
}
