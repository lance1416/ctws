import { api, type ProjectId } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { DomainError, NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser } from '../auth/authenticated'
import { type Endpoint, exists, idsOf } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import type { ProjectGraves } from '../projects'
import { forgetAddresses } from '../resources'
import { goesWith } from './goes'
import { relationsOf } from './read'
import {
  addRelation,
  getRelation,
  MentionIsReadOnly,
  noteRelation,
  removeRelation,
  toRelationResponse,
} from './store'

/** Relations join two modules' things, so the shell owns them; each module only names its own. */
export const relationRoutes: FastifyPluginAsyncZod<{
  registry: LinkRegistry
  graves: ProjectGraves
}> = async (app, { registry, graves }) => {
  const readOnly = (e: unknown) => {
    if (e instanceof MentionIsReadOnly) throw new DomainError('conflict', { detail: e.message })
    throw e
  }
  serve(app, [
    on(api.relations.of, async (req) => {
      const { workspaceId } = currentUser(req)
      const { types, goes, ...of } = req.query
      // A foreign or deleted thing is a 404, not an empty page.
      if (!(await exists(registry, app.db, workspaceId, of))) throw new NotFound('Object')
      const related = await relationsOf(registry, app.db, workspaceId, of, types)
      if (!goes) return related
      return app.db.transaction(async (tx) => {
        const { endsAlone } = registry.of(of.type)
        const same = await idsOf(registry, tx, workspaceId, of)
        const ids = endsAlone ? [of.id] : same
        const gone = ids.map((id) => ({ type: of.type, id }))
        // What it takes with it goes with all that is on that too.
        if (of.type === 'project') {
          gone.push(...(await graves(tx, workspaceId, of.id as ProjectId)))
        }
        gone.push(...((await registry.of(of.type).takes?.(tx, workspaceId, of.id)) ?? []))
        const thing = { type: of.type, ids }
        const counts = await goesWith(registry, tx, workspaceId, thing, gone)
        const stay = endsAlone && same.length > 1 ? { connections: 0, connectionsWithWhy: 0 } : {}
        return { ...related, goes: { ...counts, ...stay } }
      })
    }),

    on(api.relations.get, async (req) =>
      toRelationResponse(await getRelation(app.db, currentUser(req).workspaceId, req.params.id)),
    ),

    on(api.relations.create, async (req, reply) => {
      const ctx = actorOf(req)
      const { from, to, note } = req.body
      const { relation, created } = await app.db.transaction(async (tx) => {
        if (!(await exists(registry, tx, ctx.workspaceId, from))) throw new NotFound('Object')
        if (!(await exists(registry, tx, ctx.workspaceId, to))) throw new NotFound('Object')
        const same = {
          from: await idsOf(registry, tx, ctx.workspaceId, from),
          to: await idsOf(registry, tx, ctx.workspaceId, to),
        }
        return addRelation(tx, ctx, { from, to, note }, same)
      })
      if (!created) reply.code(200)
      return toRelationResponse(relation)
    }),

    on(api.relations.update, async (req) =>
      toRelationResponse(
        await app.db
          .transaction((tx) => noteRelation(tx, actorOf(req), req.params.id, req.body.note))
          .catch(readOnly),
      ),
    ),

    on(api.relations.remove, async (req) => {
      await app.db
        .transaction(async (tx) => {
          const ctx = actorOf(req)
          const all = (end: Endpoint) => idsOf(registry, tx, ctx.workspaceId, end)
          const { from, to } = toRelationResponse(
            await getRelation(tx, ctx.workspaceId, req.params.id),
          )
          await removeRelation(tx, ctx, req.params.id, all)
          await forgetAddresses(
            tx,
            ctx,
            { type: from.type, ids: await all(from) },
            { type: to.type, ids: await all(to) },
          )
        })
        .catch(readOnly)
    }),
  ])
}
