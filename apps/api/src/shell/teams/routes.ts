import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { againOnDeadlock } from '../../platform/db/deadlock'
import { AdminRequiredError } from '../admin/errors'
import { actorOf, currentUser } from '../auth/authenticated'
import { LinkOverError } from '../auth/errors'
import { signInLimits } from '../auth/limits'
import { needName } from '../auth/profile'
import { senderOf, trace } from '../trace/store'
import { TeamsOffError } from './errors'
import {
  invitationsOf,
  joinByInvitation,
  makeInvitation,
  withdrawInvitation,
  withdrawOpen,
} from './invitations'
import { removeTeam } from './removal'
import { createTeam, endMembership, membersOf, updateTeam } from './service'

export const teamRoutes: FastifyPluginAsyncZod = async (app) => {
  serve(app, [
    on(api.teams.create, async (req) => {
      const { id: by, role } = currentUser(req)
      if (!app.env.teams) throw new TeamsOffError()
      if (role !== 'admin') throw new AdminRequiredError()
      const { yourName, ...team } = req.body
      return app.db.transaction(async (tx) => {
        await needName(tx, by, yourName)
        return createTeam(tx, { by, from: senderOf(req) }, team)
      })
    }),

    on(api.teams.update, async (req) => updateTeam(app.db, currentUser(req).workspaceId, req.body)),

    on(api.teams.members, async (req) => membersOf(app.db, currentUser(req).workspaceId)),

    on(api.teams.removeMember, async (req) => {
      const { workspaceId: teamId, id: userId } = currentUser(req)
      const aboutId = req.params.userId
      return againOnDeadlock(() =>
        app.db.transaction(async (tx) => {
          if (!(await endMembership(tx, actorOf(req), aboutId))) return { withdrawn: 0 }
          await trace(tx, senderOf(req), 'removed', { userId, aboutId, teamId })
          // Who was removed may hold another link. The team is locked by now, so no join is under way.
          return { withdrawn: await withdrawOpen(tx, teamId, app.clock()) }
        }),
      )
    }),

    on(api.teams.remove, async (req) =>
      removeTeam(
        app.db,
        { ...actorOf(req), homeId: currentUser(req).homeId, from: senderOf(req) },
        req.body.name,
      ),
    ),

    on(api.teams.leave, async (req) => {
      const { workspaceId: teamId, id: userId } = currentUser(req)
      await againOnDeadlock(() =>
        app.db.transaction(async (tx) => {
          if (await endMembership(tx, actorOf(req), userId))
            await trace(tx, senderOf(req), 'left', { userId, teamId })
        }),
      )
    }),

    on(api.teams.invite, async (req) => {
      const { workspaceId, id: by } = currentUser(req)
      return makeInvitation(app.db, { workspaceId, by, from: senderOf(req) })
    }),

    on(api.teams.invitations, async (req) =>
      invitationsOf(app.db, currentUser(req).workspaceId, app.clock()),
    ),

    on(api.teams.withdraw, async (req) => {
      const { workspaceId, id: by } = currentUser(req)
      return withdrawInvitation(app.db, { workspaceId, by, from: senderOf(req) }, req.params.id)
    }),

    on(
      api.invitations.join,
      async (req) => {
        if (!app.env.teams) throw new LinkOverError()
        return {
          workspaceId: await joinByInvitation(app.db, currentUser(req).id, req.body, senderOf(req)),
        }
      },
      signInLimits(app),
    ),
  ])
}
