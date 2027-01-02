import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from 'fastify'
import { senderKey } from '../../platform/http/address'
import { ceiling, limit, type RequestHook } from '../../platform/http/guards'
import { plainProblem, RefusedError } from '../../platform/http/problem'
import { digest } from '../../platform/token'

const TOO_MANY = 'Too many attempts right now. Try again in a minute.'

/**
 * A bucket per email, or per link where a link is what opens: behind a tunnel every request shares
 * one IP. The same address in any case or spacing is the same bucket, or the limit is trivially
 * evaded. The keys stay in memory, so they hold a digest: what was typed can be of any length.
 * What names neither, as the change of a password, is counted for who is signed in.
 */
export function byWhatIsNamed(req: FastifyRequest): string {
  const { email, token } = (req.body ?? {}) as { email?: unknown; token?: unknown }
  const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (address) return `email:${digest(address)}`
  if (typeof token === 'string') return `token:${digest(token)}`
  return req.user ? `user:${req.user.id}` : (senderKey(req) ?? 'nobody')
}

/** Room for the longest password twice, each character written as an escape, and for the rest. */
const BODY_BYTES = 16 * 1024

/**
 * The limits on sign-in traffic: per email or link, plus a ceiling on the whole instance's, because
 * those buckets do not bound argon2 work across many addresses. A flood can refuse a real sign-in
 * for the rest of the minute, but nothing else slows. Made once per app, as `app.limits`: the
 * routes share the ceilings.
 */
export function authLimits(app: FastifyInstance) {
  const { authRateLimitMax: max, authCeiling } = app.env
  const named = {
    bodyLimit: BODY_BYTES,
    config: {
      rateLimit: {
        max,
        keyGenerator: byWhatIsNamed,
        errorResponseBuilder: () => new RefusedError(plainProblem(429, TOO_MANY)),
      },
    },
  }
  const wholeInstance = () => ceiling(app, { max: authCeiling, windowMs: 60_000, detail: TOO_MANY })
  const signIns = wholeInstance()
  const unproven = wholeInstance()

  /**
   * For what a link opens, and for a new account. A sender whose address is proven has a counter of
   * his own on each route, and what it refuses takes nothing from the ceiling of the sign-in. All
   * others are one sender, and a few tries of a stranger must not shut these doors: they have a
   * ceiling instead, and one apart, so that a flood here leaves the sign-in open.
   */
  const door = () => {
    const ofSender = limit(app, { max, key: (req) => senderKey(req) ?? '', detail: TOO_MANY })
    const onRequest: RequestHook = async (req, reply) => {
      if (senderKey(req) === null) return unproven(req, reply)
      await ofSender(req, reply)
      await signIns(req, reply)
    }
    return { ...named, onRequest }
  }

  return {
    /** Counts no sender: as long as all are one, a stranger's few tries would shut it for all. */
    signIn: { ...named, onRequest: signIns },
    door,
    /** Only for who is signed in, so its ceiling is apart: a flood from outside does not fill it. */
    password: { ...named, onRequest: wholeInstance() },
  } satisfies Record<string, RouteShorthandOptions | (() => RouteShorthandOptions)>
}

declare module 'fastify' {
  interface FastifyInstance {
    /** How often a sign-in, and what else needs no account, may be tried. */
    limits: ReturnType<typeof authLimits>
  }
}
