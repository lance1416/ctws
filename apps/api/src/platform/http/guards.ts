import fastifyRateLimit from '@fastify/rate-limit'
import type { FastifyInstance, FastifyReply, FastifyRequest, onRequestHookHandler } from 'fastify'
import { plainProblem, sendProblem } from './problem'

const CSRF_HEADER = 'x-ctws-client'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function requiresCsrfHeader(method: string): boolean {
  return !SAFE_METHODS.has(method)
}

/** Half of a surrogate pair on its own: with `u`, a whole pair is one character and passes. */
const LONE_SURROGATE = /\p{Surrogate}/u

/** Whether any string in what was sent passes `test`; walked without recursion, however deep. */
function holds(sent: unknown, test: (text: string) => boolean): boolean {
  const left = [sent]
  while (left.length > 0) {
    const value = left.pop()
    if (typeof value === 'string') {
      if (test(value)) return true
    } else if (typeof value === 'object' && value !== null && !Buffer.isBuffer(value)) {
      for (const [key, inner] of Object.entries(value)) left.push(key, inner)
    }
  }
  return false
}

export async function registerGuards(app: FastifyInstance): Promise<void> {
  /**
   * Only routes that declare `config.rateLimit` are limited, each saying how. Limits are checked
   * once the body is parsed, so a route can key its bucket by what the body names.
   */
  await app.register(fastifyRateLimit, {
    global: false,
    timeWindow: '1 minute',
    hook: 'preValidation',
  })

  // Postgres holds neither a NUL nor half a surrogate pair: they are refused here, not by the
  // write that would fail on them.
  app.addHook('preValidation', async (req, reply) => {
    const sent = [req.body, req.query, req.params]
    const has = (test: (text: string) => boolean) => sent.some((part) => holds(part, test))
    const detail = has((text) => text.includes('\0'))
      ? 'Text cannot contain the NUL character (U+0000).'
      : has((text) => LONE_SURROGATE.test(text))
        ? 'Text cannot contain half of a character (a lone surrogate).'
        : null
    if (!detail) return
    sendProblem(reply, plainProblem(400, detail))
    return reply
  })

  // CSRF: a browser cannot send a custom header cross-origin without a preflight, and no origin
  // is allowed one.
  app.addHook('onRequest', async (req, reply) => {
    if (requiresCsrfHeader(req.method)) return clientHeaderOnly(req, reply)
  })
}

/** Refuses a request without the client's header; also for a read that must not be an `<img>`'s. */
export async function clientHeaderOnly(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | undefined> {
  if (req.headers[CSRF_HEADER]) return
  sendProblem(reply, plainProblem(403, `Missing ${CSRF_HEADER} header`))
  return reply
}

/**
 * One counter, with no key, for every request through the routes that share the hook: nothing to
 * rotate past, and no map to grow. Past `max` in a window the rest of the window is refused with a
 * 429 that says when to come back.
 */
export function ceiling(
  app: FastifyInstance,
  { max, windowMs, detail }: { max: number; windowMs: number; detail: string },
): onRequestHookHandler {
  let window = { count: 0, until: 0 }
  return async (_req, reply) => {
    const now = app.clock().getTime()
    if (now >= window.until) window = { count: 0, until: now + windowMs }
    window.count += 1
    if (window.count <= max) return
    reply.header('retry-after', Math.ceil((window.until - now) / 1000))
    sendProblem(reply, plainProblem(429, detail))
    return reply
  }
}
