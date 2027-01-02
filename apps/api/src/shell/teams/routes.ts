import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { AdminRequiredError } from '../admin/errors'
import { actorOf, currentUser } from '../auth/authenticated'
import { needName } from '../auth/profile'
import { TeamsOffError } from './errors'
import { removeTeam } from './removal'
import { createTeam, endMembership, membersOf, updateTeam } from './service'

export const teamRoutes: FastifyPluginAsyncZod = async (app) => {
  serve(app, [
    on(api.teams.create, async (req) => {
      const { id: by, role } = currentUser(req)
      if (!app.env.teams) throw new TeamsOffError()
      if (role !== 'admin') throw new AdminRequiredError()
      const { name, color, yourName } = req.body
      const id = await app.db.transaction(async (tx) => {
        await needName(tx, by, yourName)
        return createTeam(tx, { by, now: app.clock() }, { name, color })
      })
      return { id, name, color, role: 'owner' as const }
    }),

    on(api.teams.update, async (req) => updateTeam(app.db, currentUser(req).workspaceId, req.body)),

    on(api.teams.members, async (req) => membersOf(app.db, currentUser(req).workspaceId)),

    on(api.teams.removeMember, async (req) => {
      const { workspaceId } = currentUser(req)
      await app.db.transaction((tx) => endMembership(tx, workspaceId, req.params.userId))
    }),

    on(api.teams.remove, async (req) =>
      removeTeam(app.db, { ...actorOf(req), homeId: currentUser(req).homeId }, req.body.name),
    ),

    on(api.teams.leave, async (req) => {
      const { workspaceId, id } = currentUser(req)
      await app.db.transaction((tx) => endMembership(tx, workspaceId, id))
    }),
  ])
}
