import { dayIn } from '@ctws/core'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Actor } from '../../platform/db/scope'
import { SESSION_COOKIE, setSessionCookie } from './cookie'
import { OtherAccountError, SessionRequiredError } from './errors'
import type { Account } from './service'
import { findSessionAccount } from './session'

declare module 'fastify' {
  interface FastifyRequest {
    user: Account | null
  }
}

/** Whose the request is, when the page says: another tab may have changed the session under it. */
const ACCOUNT_HEADER = 'x-ctws-account'

/** Every route registered in `scope` needs a live session. Call before registering routes. */
export function authenticated(scope: FastifyInstance): void {
  scope.decorateRequest('user', null)
  scope.addHook('onRoute', (route) => {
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

/** The signed-in workspace and the app clock's now, for a write. */
export function actorOf(req: FastifyRequest): Actor {
  return { workspaceId: currentUser(req).workspaceId, now: req.server.clock() }
}
