import { type UserId, WORKSPACE_HEADER, workspaceId } from '@ctws/contracts'
import { dayIn } from '@ctws/core'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Actor, Reader } from '../../platform/db/scope'
import { SESSION_COOKIE, setSessionCookie } from './cookie'
import { NotAMemberError, OtherAccountError, SessionRequiredError } from './errors'
import { membershipOf } from './membership'
import type { Account } from './service'
import { findSessionAccount } from './session'

declare module 'fastify' {
  interface FastifyRequest {
    user: Account | null
  }
}

/** Whose the request is, when the page says: another tab may have changed the session under it. */
const ACCOUNT_HEADER = 'x-ctws-account'

/**
 * Every route registered in `scope` needs a live session, and a place in the workspace that the
 * request names. Call before registering routes.
 */
export function authenticated(scope: FastifyInstance): void {
  scope.decorateRequest('user', null)
  scope.addHook('onRoute', (route) => {
    // `serve` sets this on each of its routes, and it is `serve` that refuses a team at an endpoint
    // that is not for one. A route registered without it would be open to every team.
    if (route.config?.forAccount === undefined) {
      throw new Error(`${String(route.method)} ${route.url}: not registered by serve`)
    }
    route.schema = { ...route.schema, security: [{ session: [] }] }
  })
  scope.addHook('onRequest', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    const window = { ttlDays: scope.env.sessionTtlDays, now: scope.clock() }
    const session = token ? await findSessionAccount(scope.db, token, window) : null
    if (!token || !session) throw new SessionRequiredError()
    const meant = req.headers[ACCOUNT_HEADER]
    if (meant !== undefined && meant !== session.account.id) throw new OtherAccountError()
    // The browser drops the cookie at its own expiry, so it slides with the session.
    if (session.renewedUntil) setSessionCookie(reply, scope.env, token, session.renewedUntil)
    req.user = session.account
    // Of the private workspace, until the request turns out to be for another.
    req.isOwner = true
    const named = req.headers[WORKSPACE_HEADER]
    if (named === undefined || req.routeOptions.config.forAccount) return
    // Read for each request, so that a person who was removed is out at the next one.
    const id = workspaceId.safeParse(named)
    const membership = id.success
      ? await membershipOf(scope.db, session.account, id.data, scope.env.teams)
      : null
    if (!membership) throw new NotAMemberError()
    req.user = {
      ...session.account,
      workspaceId: membership.workspaceId,
      teamRole: membership.role,
    }
    req.isTeam = membership.kind === 'team'
    req.isOwner = membership.role === 'owner'
  })
  // As the last step, so that a refusal says it too, wherever it was made. Two workspaces share
  // each address: without this a cache could answer for one with what it kept of the other.
  scope.addHook('onSend', async (req, reply) => {
    if (req.routeOptions.config.forAccount) return
    // Beside what the route says that its answer is of, too.
    const own = reply.getHeader('vary')
    reply.header('vary', own ? `${String(own)}, ${WORKSPACE_HEADER}` : WORKSPACE_HEADER)
  })
}

export function currentUser(req: FastifyRequest): Account {
  if (!req.user) throw new SessionRequiredError()
  return req.user
}

const todays = new WeakMap<FastifyRequest, string>()

/**
 * Today in the account's zone by the app clock, worked out the first time a request asks, so every
 * countdown in one answer shares it.
 */
export function todayOf(req: FastifyRequest): string {
  let today = todays.get(req)
  if (today === undefined) {
    today = dayIn(req.server.clock(), currentUser(req).timezone)
    todays.set(req, today)
  }
  return today
}

/** The request's workspace, read in the zone of the person who asks. */
export function readerOf(req: FastifyRequest): Reader {
  const { workspaceId, timezone } = currentUser(req)
  return { workspaceId, isTeam: req.isTeam ?? false, zone: timezone }
}

/** The same, with the person and the app clock's now, for a write. */
export function actorOf(req: FastifyRequest): Actor & { by: UserId } {
  return { ...readerOf(req), by: currentUser(req).id, now: req.server.clock() }
}
