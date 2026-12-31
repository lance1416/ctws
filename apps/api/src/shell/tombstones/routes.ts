import { api, type DeletedKind } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { currentUser } from '../auth/authenticated'
import type { Restorable } from '../deletions/kinds'
import { wayBack } from '../deletions/list'
import { getTombstone } from './store'

type Options = { kinds: ReadonlyMap<DeletedKind, Restorable> }

/** A deleted thing's old address asks here what it was. */
export const tombstoneRoutes: FastifyPluginAsyncZod<Options> = async (app, { kinds }) => {
  serve(app, [
    on(api.tombstones.get, async (req) => {
      const { workspaceId } = currentUser(req)
      const ctx = { workspaceId, now: app.clock() }
      let asked = req.params
      let found = await getTombstone(app.db, workspaceId, asked)
      if (!found) {
        const last = await kinds.get(asked.type)?.lastAt?.(app.db, ctx, asked.id)
        if (last) {
          asked = { type: asked.type, id: last }
          found = await getTombstone(app.db, workspaceId, asked)
        }
      }
      if (!found) throw new NotFound('Tombstone')
      return { ...found, restore: await wayBack(app.db, ctx, asked) }
    }),
  ])
}
