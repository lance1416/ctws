import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { FastifyRequest } from 'fastify'
import { NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser } from '../auth/authenticated'
import { exists } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import { connectionsOf, type ConnectionSources, pairOf } from './read'
import { connect, disconnect, undo, type Writing } from './write'

/** What joins two things is spread over the modules' fields and the shell's relations. */
export const connectionRoutes: FastifyPluginAsyncZod<{
  registry: LinkRegistry
  sources: ConnectionSources
}> = async (app, { registry, sources }) => {
  const by = (req: FastifyRequest): Writing => {
    const ctx = actorOf(req)
    const { workspaceId, timezone } = currentUser(req)
    return { registry, sources, workspaceId, ctx, timezone, at: { now: ctx.now, timezone } }
  }
  serve(app, [
    on(api.connections.of, async (req) => {
      const w = by(req)
      const { type, id } = req.query
      if (!(await exists(registry, app.db, w.workspaceId, { type, id }))) {
        throw new NotFound('Object')
      }
      return connectionsOf(w, app.db, req.query)
    }),

    on(api.connections.pair, async (req) => {
      const w = by(req)
      const { type, id, withType, withId } = req.query
      const [a, b] = [
        { type, id },
        { type: withType, id: withId },
      ]
      for (const end of [a, b]) {
        if (!(await exists(registry, app.db, w.workspaceId, end))) throw new NotFound('Object')
      }
      return pairOf(w, app.db, a, b)
    }),

    on(api.connections.connect, (req) =>
      app.db.transaction((tx) => connect(by(req), tx, req.body)),
    ),

    on(api.connections.disconnect, (req) =>
      app.db.transaction((tx) => disconnect(by(req), tx, req.body.from, req.body.to)),
    ),

    on(api.connections.undo, async (req) => {
      await app.db.transaction((tx) => undo(by(req), tx, req.body.steps))
    }),
  ])
}
