import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from 'fastify'
import { ceiling } from '../../platform/http/guards'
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
  return typeof token === 'string' ? `token:${digest(token)}` : `ip:${req.ip}`
}

/** Room for the longest password twice, each character written as an escape, and for the rest. */
const BODY_BYTES = 16 * 1024

/**
 * The limits on sign-in traffic: per email or link, plus one ceiling on the whole instance's,
 * because those buckets do not bound argon2 work across many addresses. A flood can refuse a real
 * sign-in for the rest of the minute, but nothing else slows. Make it once per app: the routes it
 * is spread on share the ceiling.
 */
export function signInLimits(app: FastifyInstance): RouteShorthandOptions {
  return {
    bodyLimit: BODY_BYTES,
    config: { rateLimit: { max: app.env.authRateLimitMax, keyGenerator: byWhatIsNamed } },
    onRequest: ceiling(app, {
      max: app.env.authCeiling,
      windowMs: 60_000,
      detail: 'Too many sign-in attempts right now',
    }),
  }
}
