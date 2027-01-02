import { api, type ProjectId } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { DomainError, NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser, readerOf } from '../auth/authenticated'
import { type Endpoint, exists, idsOf } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import type { ProjectGraves } from '../projects'
import { replacedBy } from '../members'
import { forgetAddresses } from '../resources'
import { goesWith, NOTHING_GOES } from './goes'
import { relationsOf } from './read'
import {
  addRelation,
  getRelation,
  lockLine,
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
      const reader = readerOf(req)
      const { workspaceId } = reader
      const { types, goes, ...of } = req.query
      // A foreign or deleted thing is a 404, not an empty page.
      if (!(await exists(registry, app.db, reader, of))) throw new NotFound('Object')
      const related = await relationsOf(registry, app.db, reader, of, types)
      if (!goes) return related
      return app.db.transaction(async (tx) => {
        const { endsAlone } = registry.of(of.type)
        const ids = await idsOf(registry, tx, workspaceId, of)
        // All that is on it stays, on another of them.
        if (endsAlone && ids.length > 1) return { ...related, goes: NOTHING_GOES }
        const gone = ids.map((id) => ({ type: of.type, id }))
        // What it takes with it goes with all that is on that too.
        if (of.type === 'project') {
          gone.push(...(await graves(tx, workspaceId, of.id as ProjectId)))
        }
        gone.push(...((await registry.of(of.type).takes?.(tx, workspaceId, of.id)) ?? []))
        const thing = { type: of.type, ids }
        return { ...related, goes: await goesWith(registry, tx, actorOf(req), thing, gone) }
      })
    }),

    on(api.relations.get, async (req) =>
      toRelationResponse(await getRelation(app.db, currentUser(req).workspaceId, req.params.id)),
    ),

    on(api.relations.create, async (req, reply) => {
      const ctx = actorOf(req)
      const { from, to, note } = req.body
      const { relation, created } = await app.db.transaction(async (tx) => {
        if (!(await exists(registry, tx, ctx, from))) throw new NotFound('Object')
        if (!(await exists(registry, tx, ctx, to))) throw new NotFound('Object')
        const same = {
          from: await idsOf(registry, tx, ctx.workspaceId, from),
          to: await idsOf(registry, tx, ctx.workspaceId, to),
        }
        return addRelation(tx, ctx, { from, to, note }, same)
      })
      if (!created) reply.code(200)
      return toRelationResponse(relation)
    }),

    on(api.relations.update, async (req) => {
      const ctx = actorOf(req)
      const { row, ...said } = await app.db
        .transaction(async (tx) => {
          const was = await lockLine(tx, ctx, req.params.id)
          const row = await noteRelation(tx, ctx, req.params.id, req.body.note)
          return { row, ...(was && replacedBy(ctx, { note: req.body.note }, { note: was.note })) }
        })
        .catch(readOnly)
      return { ...toRelationResponse(row), ...said }
    }),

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
