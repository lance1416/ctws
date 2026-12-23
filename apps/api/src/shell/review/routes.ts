import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { currentUser } from '../auth/authenticated'
import { on, serve } from '../../platform/http/serve'
import { daysUpTo } from '../../platform/zone'
import type { WeekCounts } from '../module'

/**
 * What every module counts of a week, for the review's "Also this week": meetings held,
 * messages sent, people added. The week runs to the end of its last day or to now, whichever is
 * first: a meeting later today has not been held.
 */
export const reviewCountRoutes: FastifyPluginAsyncZod<{ counters: readonly WeekCounts[] }> = async (
  app,
  { counters },
) => {
  serve(app, [
    on(api.review.counts, async (req) => {
      const { workspaceId, timezone } = currentUser(req)
      const window = daysUpTo(req.query.from, req.query.to, timezone, app.clock())
      const counted = await Promise.all(counters.map((count) => count(app.db, workspaceId, window)))
      return { counts: Object.assign({}, ...counted) as Record<string, number> }
    }),
  ])
}
