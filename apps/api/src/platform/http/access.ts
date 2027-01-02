import type { FastifyInstance } from 'fastify'
import {
  createLocalJWKSet,
  errors,
  jwtVerify,
  type JSONWebKeySet,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose'
import type { Env } from '../config'
import { AccessRequiredError } from '../errors'
import { workLog } from './log'
import { plainProblem, sendProblem } from './problem'

type Clock = () => Date

/** Where the keys come from that the tokens of a team domain are signed with. */
export type KeysOf = (domain: string) => JWTVerifyGetKey

/**
 * The one request that needs no token: the container's own health check, which comes from inside and
 * has none. Compared as it was sent, so no other spelling of an address is ever let through.
 */
const isHealthCheck = (method: string, url: string) => method === 'GET' && url === '/api/v1/health'

/** In the header that Cloudflare sets. The cookie beside it is the browser's, and may be absent. */
const TOKEN_HEADER = 'cf-access-jwt-assertion'

/** Three parts and nothing else: two headers arrive joined by a comma, and are refused. */
const TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/

/**
 * A token counts from the second it is made, by Cloudflare's clock. With this server's clock a
 * little behind, each sign-in would first be refused as not begun.
 */
const CLOCKS_APART_S = 30

const SECOND = 1000
/** How old the keys may be before they are read again, so one that was withdrawn stops counting. */
const KEYS_FRESH_MS = 600 * SECOND
/** The least time between two readings, however many tokens name a key that is not among them. */
const READ_AGAIN_MS = 30 * SECOND
/** The same while there are no keys at all and nobody can come in. */
const RETRY_MS = 5 * SECOND
const READ_TIMEOUT_MS = 5 * SECOND
/** How often a reason for refusing is said, as anybody can send as many requests as he likes. */
const SAY_AGAIN_MS = 60 * SECOND

/** The keys were not to be had, which says nothing about the token. */
class KeysUnreadError extends Error {
  override name = 'KeysUnreadError'
  constructor(readonly code: string) {
    super('The keys of Cloudflare Access could not be read')
  }
}

async function readKeys(domain: string, ask: typeof fetch): Promise<JWTVerifyGetKey> {
  const answer = await ask(`https://${domain}/cdn-cgi/access/certs`, {
    redirect: 'error',
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  })
  if (answer.status !== 200) throw new KeysUnreadError(`HTTP_${answer.status}`)
  const set = (await answer.json()) as JSONWebKeySet
  const keys = createLocalJWKSet(set)
  // Taken, an empty set would replace good keys and lock everybody out.
  if (set.keys.length === 0) throw new KeysUnreadError('NO_KEYS')
  return keys
}

/**
 * The keys as Cloudflare publishes them, read at the start and kept. jose's own remote set is not
 * used: it refuses every token once its keys are old and a new reading fails, and it asks again for
 * each request while readings fail.
 */
export function cloudflareKeys(clock: Clock, ask: typeof fetch = fetch): KeysOf {
  return (domain) => {
    const failed = workLog(clock)
    let kept: JWTVerifyGetKey | undefined
    let readAt = -Infinity
    let askedAt = -Infinity
    let reading: Promise<void> | undefined

    // Either way, so a system clock that is set back does not stop the readings.
    const since = (then: number) => Math.abs(clock().getTime() - then)

    const read = async () => {
      try {
        kept = await readKeys(domain, ask)
        readAt = clock().getTime()
      } catch (error) {
        failed('access keys', error)
      }
    }
    /** Reads them unless that was tried within `pause`; who comes meanwhile waits for the same. */
    const renew = async (pause: number) => {
      if (!reading && since(askedAt) >= pause) {
        askedAt = clock().getTime()
        reading = read().finally(() => (reading = undefined))
      }
      await reading
    }
    void renew(0)

    return async (header, token) => {
      if (!kept) await renew(RETRY_MS)
      else if (since(readAt) >= KEYS_FRESH_MS) await renew(READ_AGAIN_MS)
      if (!kept) throw new KeysUnreadError('NONE_KEPT')
      try {
        return await kept(header, token)
      } catch (error) {
        if (!(error instanceof errors.JWKSNoMatchingKey)) throw error
        // Signed with a key that is newer than the last reading, or with nobody's.
        await renew(READ_AGAIN_MS)
        return kept(header, token)
      }
    }
  }
}

const CLAIM_REASONS: Record<string, string> = {
  iss: 'issuer',
  aud: 'audience',
  exp: 'end',
  nbf: 'start',
}

/** What is wrong with a token, or null when the failure is not the token's. */
function reasonOf(error: unknown): string | null {
  if (error instanceof errors.JWTExpired) return 'end'
  if (error instanceof errors.JWTClaimValidationFailed) return CLAIM_REASONS[error.claim] ?? 'claim'
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'signature'
  if (error instanceof errors.JOSEAlgNotAllowed) return 'algorithm'
  if (error instanceof errors.JWKSNoMatchingKey) return 'key'
  if (error instanceof errors.JWKSMultipleMatchingKeys) return 'key'
  if (error instanceof errors.JWSInvalid) return 'form'
  if (error instanceof errors.JWTInvalid) return 'form'
  if (error instanceof errors.JOSENotSupported) return 'form'
  return null
}

/** One line for a reason, and with the next one how many more were refused for it in between. */
function refusalLog(clock: Clock): (reason: string) => void {
  const said = new Map<string, { at: number; unsaid: number }>()
  return (reason) => {
    const now = clock()
    const last = said.get(reason)
    if (last && Math.abs(now.getTime() - last.at) < SAY_AGAIN_MS) {
      last.unsaid += 1
      return
    }
    said.set(reason, { at: now.getTime(), unsaid: 0 })
    console.warn(
      JSON.stringify({
        time: now.toISOString(),
        level: 'warn',
        work: 'access',
        refused: reason,
        ...(last && last.unsaid > 0 && { more: last.unsaid }),
      }),
    )
  }
}

/** Who Access says it is. A service token is proven too, but it is nobody's and has no address. */
const emailOf = ({ email }: JWTPayload) =>
  typeof email === 'string' && email !== '' ? email : null

/**
 * With `access` set, nothing answers a request without a token of Cloudflare Access made for this
 * app: no page, no file, no endpoint, whatever way the request came. Any doubt refuses. Call it
 * before whatever else may answer.
 */
export function requireAccess(
  app: FastifyInstance,
  access: Env['access'],
  keysOf: KeysOf = cloudflareKeys(app.clock),
): void {
  app.decorateRequest('accessEmail', null)
  if (!access) return

  const keys = keysOf(access.teamDomain)
  const refused = refusalLog(app.clock)
  const failed = workLog(app.clock)

  app.addHook('onRequest', async (req, reply) => {
    if (isHealthCheck(req.method, req.url)) return

    const refuse = (reason: string) => {
      refused(reason)
      reply.header('cache-control', 'no-store')
      return new AccessRequiredError()
    }
    const token = req.headers[TOKEN_HEADER]
    if (token === undefined) throw refuse('no token')
    if (typeof token !== 'string' || !TOKEN.test(token)) throw refuse('form')

    try {
      const { payload } = await jwtVerify(token, keys, {
        algorithms: ['RS256'],
        issuer: `https://${access.teamDomain}`,
        audience: access.audience,
        // Without this, a token that names no end would have none.
        requiredClaims: ['exp'],
        currentDate: app.clock(),
        clockTolerance: CLOCKS_APART_S,
      })
      req.accessEmail = emailOf(payload)
    } catch (error) {
      const reason = reasonOf(error)
      if (reason !== null) throw refuse(reason)
      // `cloudflareKeys` has said already why it could not read them.
      if (!(error instanceof KeysUnreadError)) failed('access check', error)
      reply.headers({ 'cache-control': 'no-store', 'retry-after': RETRY_MS / SECOND })
      return sendProblem(
        reply,
        plainProblem(503, 'Can’t check your Cloudflare Access sign-in. Try again in a moment.'),
      )
    }
  })
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The address in the proven Access token; null without the check, or for a service token. */
    accessEmail: string | null
  }
}
