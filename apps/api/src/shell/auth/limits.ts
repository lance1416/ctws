import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from 'fastify'
import { senderKey } from '../../platform/http/address'
import { ceiling, limit } from '../../platform/http/guards'
import { digest } from '../../platform/token'

/**
 * A bucket per email, or per link where a link is what opens: behind a tunnel every request shares
 * one IP. The same address in any case or spacing is the same bucket, or the limit is trivially
 * evaded. The keys stay in memory, so they hold a digest: what was typed can be of any length.
 */
export function byWhatIsNamed(req: FastifyRequest): string {
  const { email, token } = (req.body ?? {}) as { email?: unknown; token?: unknown }
  const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
  if (address) return `email:${digest(address)}`
  return typeof token === 'string' ? `token:${digest(token)}` : senderKey(req)
}

/** Room for the longest password twice, each character written as an escape, and for the rest. */
const BODY_BYTES = 16 * 1024

/**
 * The limits on sign-in traffic: per email or link, plus one ceiling on the whole instance's,
 * because those buckets do not bound argon2 work across many addresses. A flood can refuse a real
 * sign-in for the rest of the minute, but nothing else slows. Made once per app, as `app.limits`:
 * the routes share the ceiling.
 */
export function authLimits(app: FastifyInstance) {
  const { authRateLimitMax: max, authCeiling } = app.env
  const named = {
    bodyLimit: BODY_BYTES,
    config: { rateLimit: { max, keyGenerator: byWhatIsNamed } },
  }
  const wholeInstance = () =>
    ceiling(app, {
      max: authCeiling,
      windowMs: 60_000,
      detail: 'Too many sign-in attempts right now',
    })
  const shared = wholeInstance()

  return {
    /** Counts no sender: as long as all are one, a stranger's few tries would shut it for all. */
    signIn: { ...named, onRequest: shared },
    /**
     * For what a link opens, and for a new account; each route has a counter of its own. The sender
     * is counted first, so what is refused here takes nothing from the ceiling of the sign-in.
     */
    door: () => ({
      ...named,
      onRequest: [
        limit(app, { max, key: senderKey, detail: 'Too many attempts right now' }),
        shared,
      ],
    }),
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
