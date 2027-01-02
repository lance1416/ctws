import { api } from '@ctws/contracts'
import type { FastifyInstance } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { currentUser } from '../auth/authenticated'
import { makeResetLink } from '../auth/reset'
import { registerUser } from '../auth/service'
import { readTrace } from '../trace/read'
import { senderOf } from '../trace/store'
import { AdminRequiredError } from './errors'
import { getAdminUser, listUsers, updateUser } from './service'

/** Nested inside an `authenticated` scope: admin accounts only. */
function adminOnly(scope: FastifyInstance): void {
  scope.addHook('onRequest', async (req) => {
    if (currentUser(req).role !== 'admin') throw new AdminRequiredError()
  })
}

// Accounts, and who signed in to them. Nothing here reads or writes workspace content: an instance
// admin administers accounts, it does not gain access to other users' data.
export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  adminOnly(app)

  serve(app, [
    on(api.admin.listUsers, async (req) => {
      const { rows, page } = await listUsers(app.db, req.query)
      return { users: rows, page }
    }),

    on(api.admin.createUser, async (req) => {
      const { role, ...credentials } = req.body
      const { userId } = await registerUser(app.db, credentials, {
        now: app.clock(),
        explicitRole: role,
      })
      return getAdminUser(app.db, userId)
    }),

    on(api.admin.getUser, async (req) => getAdminUser(app.db, req.params.id)),

    on(api.admin.updateUser, async (req) =>
      updateUser(app.db, req.params.id, req.body, app.clock()),
    ),

    on(api.admin.resetLink, async (req) => {
      const made = { madeBy: currentUser(req).id, from: senderOf(req) }
      const { token, expiresAt } = await makeResetLink(app.db, req.params.id, made)
      return { token, expiresAt: expiresAt.toISOString() }
    }),

    on(api.admin.trace, async (req) =>
      readTrace(app.db, { now: app.clock(), zone: currentUser(req).timezone }, req.query),
    ),
  ])
}
