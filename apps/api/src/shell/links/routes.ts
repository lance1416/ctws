import { api } from '@ctws/contracts'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { currentUser } from '../auth/authenticated'
import { connectedTo, type ConnectionSources } from '../connections/read'
import { inboxId } from '../projects/queries'
import { candidatesFor, exists } from './read'
import { pageOf, spanOf } from '../../platform/db/page'
import { SEARCH_GROUP, type ObjectType } from '@ctws/contracts'
import type { LinkRegistry } from './registry'

/** Candidates per type, so a box full of tasks still shows people. */
const CANDIDATES_PER_TYPE = 8

/** Search's kinds in their fixed order: people first, notes last. */
const SEARCH_ORDER: readonly ObjectType[] = [
  'person',
  'organisation',
  'task',
  'project',
  'meeting',
  'communication',
  'reading',
  'note',
]

/** The search across every module's things, for the picker and Ctrl K; each module names its own. */
export const linkRoutes: FastifyPluginAsyncZod<{
  registry: LinkRegistry
  sources: ConnectionSources
}> = async (app, { registry, sources }) => {
  const atOf = (req: FastifyRequest) => ({ now: app.clock(), timezone: currentUser(req).timezone })
  serve(app, [
    on(api.links.candidates, async (req) => {
      const { workspaceId } = currentUser(req)
      const { type, id } = req.query
      const of = type && id ? { type, id } : null
      if (of && !(await exists(registry, app.db, workspaceId, of))) throw new NotFound('Object')
      const ask = { text: req.query.q ?? '', perType: CANDIDATES_PER_TYPE, kinds: req.query.kinds }
      const but =
        of && req.query.connected === 'without'
          ? [
              ...(await connectedTo({ registry, sources, workspaceId, at: atOf(req) }, app.db, of)),
              { type: 'project' as const, id: await inboxId(app.db, workspaceId) },
            ]
          : []
      return { candidates: await candidatesFor(registry, app.db, workspaceId, of, ask, but) }
    }),

    // One question for every kind: each kind's first few and its total, or one kind's
    // page; the counts and the rows are each module's own reading of the text.
    on(api.search.everything, async (req) => {
      const { workspaceId } = currentUser(req)
      const { q: text, kind, recent = [] } = req.query
      const notes = req.query.notes === 'true'
      const kinds = SEARCH_ORDER.filter((t) => registry.order.includes(t) && (!kind || t === kind))
      if (kind) {
        const asked = { limit: req.query.limit, cursor: req.query.cursor }
        const { limit, offset } = spanOf(asked)
        const linkable = registry.of(kind)
        const [rows, total] = await Promise.all([
          linkable.rows(app.db, workspaceId, { text, limit, offset, recent, notes }),
          linkable.count(app.db, workspaceId, text, undefined, notes),
        ])
        const { rows: items, page } = pageOf(rows, asked)
        return { groups: total > 0 ? [{ type: kind, total, items }] : [], page }
      }
      const groups = await Promise.all(
        kinds.map(async (type) => {
          const linkable = registry.of(type)
          const [items, total] = await Promise.all([
            linkable.rows(app.db, workspaceId, { text, limit: SEARCH_GROUP, recent, notes }),
            linkable.count(app.db, workspaceId, text, undefined, notes),
          ])
          return { type, total, items }
        }),
      )
      return { groups: groups.filter((g) => g.total > 0), page: null }
    }),
  ])
}
