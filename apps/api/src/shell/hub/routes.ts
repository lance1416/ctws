import { api } from '@ctws/contracts'
import { joinReady, joinToday } from '@ctws/core'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser } from '../auth/authenticated'
import { type Asker, fromEach, rowsAt } from './join'
import type { HubSource } from './source'

/**
 * A person's own day: the private workspace joined with what is theirs in each team. Each read is
 * of one workspace, and they are joined here.
 */
export const hubRoutes: FastifyPluginAsyncZod<{
  source: HubSource
}> = async (app, { source }) => {
  const askerOf = (req: FastifyRequest): Asker => ({
    home: actorOf(req),
    account: currentUser(req),
    teamsOn: app.env.teams,
  })

  serve(app, [
    on(api.hub.today, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) =>
        rowsAt(at, await source.today(q, at)),
      )
      return { tasks: joinToday(lists.flat()) }
    }),

    on(api.hub.ready, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) =>
        rowsAt(at, await source.ready(q, at)),
      )
      return { tasks: joinReady(lists.flat()) }
    }),
  ])
}
