import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { againOnDeadlock } from '../../platform/db/deadlock'
import { AdminRequiredError } from '../admin/errors'
import { actorOf, currentUser } from '../auth/authenticated'
import { LinkOverError } from '../auth/errors'
import { signInLimits } from '../auth/limits'
import { needName } from '../auth/profile'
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
      return againOnDeadlock(() =>
        app.db.transaction(async (tx) => {
          await endMembership(tx, actorOf(req), req.params.userId)
          // Who was removed may hold another link. The team is locked by now, so no join is under way.
          return { withdrawn: await withdrawOpen(tx, workspaceId, app.clock()) }
        }),
      )
    }),

    on(api.teams.remove, async (req) =>
      removeTeam(app.db, { ...actorOf(req), homeId: currentUser(req).homeId }, req.body.name),
    ),

    on(api.teams.leave, async (req) => {
      await againOnDeadlock(() =>
        app.db.transaction((tx) => endMembership(tx, actorOf(req), currentUser(req).id)),
      )
    }),

    on(api.teams.invite, async (req) => {
      const { workspaceId, id: by } = currentUser(req)
      return makeInvitation(app.db, { workspaceId, by, now: app.clock() })
    }),

    on(api.teams.invitations, async (req) =>
      invitationsOf(app.db, currentUser(req).workspaceId, app.clock()),
    ),

    on(api.teams.withdraw, async (req) =>
      withdrawInvitation(app.db, currentUser(req).workspaceId, req.params.id, app.clock()),
    ),

    on(
      api.invitations.join,
      async (req) => {
        if (!app.env.teams) throw new LinkOverError()
        return {
          workspaceId: await joinByInvitation(app.db, currentUser(req).id, req.body, app.clock()),
        }
      },
      signInLimits(app),
    ),
  ])
}
