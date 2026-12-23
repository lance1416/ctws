import fastifyRateLimit from '@fastify/rate-limit'
import type { FastifyInstance, onRequestHookHandler } from 'fastify'
import { plainProblem, sendProblem } from './problem'

const CSRF_HEADER = 'x-ctws-client'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function requiresCsrfHeader(method: string): boolean {
  return !SAFE_METHODS.has(method)
}

/** Whether any string in what was sent holds a NUL; walked without recursion, however deep. */
function hasNul(sent: unknown): boolean {
  const left = [sent]
  while (left.length > 0) {
    const value = left.pop()
    if (typeof value === 'string') {
      if (value.includes('\0')) return true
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

  // Postgres holds no NUL in text: it is refused here, not by the write that would fail on it.
  app.addHook('preValidation', async (req, reply) => {
    if (![req.body, req.query, req.params].some(hasNul)) return
    return sendProblem(reply, plainProblem(400, 'Text cannot contain the NUL character (U+0000).'))
  })

  // CSRF: a browser cannot send a custom header cross-origin without a preflight, and no origin
  // is allowed one.
  app.addHook('onRequest', async (req, reply) => {
    if (!requiresCsrfHeader(req.method)) return
    if (req.headers[CSRF_HEADER]) return
    return sendProblem(reply, plainProblem(403, `Missing ${CSRF_HEADER} header`))
  })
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
    return sendProblem(reply, plainProblem(429, detail))
  }
}
