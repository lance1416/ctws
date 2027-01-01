import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser, readerOf } from '../auth/authenticated'
import { exists, idsOf } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import { unconnected } from './connected'
import { previewOne } from './preview'
import { removeResource } from './removal'
import {
  addResource,
  pinnedOnActiveProjects,
  refreshPreview,
  resourcesOf,
  toResourceResponse,
  updateResource,
} from './store'
import type { Resource } from './tables'

/** Resources hang on any kind of thing, so the shell owns them; the owner's module names it. */
export const resourceRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  const previews = { previews: app.previews !== null }
  const answer = (row: Resource) => toResourceResponse(row, previews)
  /**
   * Starts fetching a waiting card at once, without the request waiting for it; the minute's
   * round picks up any this misses (the server stopping halfway, say).
   */
  const fetchCard = (row: Resource) => {
    const previewer = app.previews
    if (!previewer || row.previewState !== 'pending') return
    void previewOne(app.db, app.storage, previewer, row.id, app.clock).catch(() => undefined)
  }

  serve(app, [
    on(api.resources.of, async (req) => {
      const reader = readerOf(req)
      const { workspaceId } = reader
      if (!(await exists(registry, app.db, reader, req.query))) throw new NotFound('Object')
      const ids = await idsOf(registry, app.db, workspaceId, req.query)
      const rows = await resourcesOf(app.db, workspaceId, req.query, ids)
      const owner = { type: req.query.type, ids }
      const shown = await unconnected(registry, app.db, reader, owner, rows)
      return { resources: shown.map(answer) }
    }),

    on(api.resources.pinned, async (req) => {
      const rows = await pinnedOnActiveProjects(app.db, currentUser(req).workspaceId)
      return { resources: rows.map(answer) }
    }),

    on(api.resources.create, async (req, reply) => {
      const ctx = actorOf(req)
      const row = await app.db.transaction(async (tx) => {
        if (!(await exists(registry, tx, ctx, req.body.owner))) {
          throw new NotFound('Object')
        }
        const ids = await idsOf(registry, tx, ctx.workspaceId, req.body.owner)
        return addResource(tx, ctx, req.body, ids)
      })
      if (row.existing) reply.code(200)
      else fetchCard(row)
      return answer(row)
    }),

    on(api.resources.update, async (req) => {
      const row = await app.db.transaction((tx) => {
        const ctx = actorOf(req)
        return updateResource(tx, ctx, req.params.id, req.body, (owner) =>
          idsOf(registry, tx, ctx.workspaceId, owner),
        )
      })
      fetchCard(row)
      return answer(row)
    }),

    on(api.resources.refreshPreview, async (req) => {
      const row = await app.db.transaction((tx) =>
        refreshPreview(tx, actorOf(req), req.params.id, previews),
      )
      fetchCard(row)
      return answer(row)
    }),

    on(api.resources.remove, async (req) => {
      const ctx = actorOf(req)
      const undo = await app.db.transaction((tx) =>
        removeResource(registry, tx, ctx, req.params.id),
      )
      return { undo }
    }),
  ])
}
