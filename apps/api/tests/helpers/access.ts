import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import type { vi } from 'vitest'

/** Tokens as Cloudflare Access makes them, signed with keys of the test's own. */

export const NOW = new Date('2027-01-02T09:00:00Z')
export const SECONDS = NOW.getTime() / 1000
export const DOMAIN = 'team.cloudflareaccess.com'
export const AUDIENCE = 'a1'.repeat(32)

export type Pair = Awaited<ReturnType<typeof keyPair>>
export async function keyPair(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' }
  return { kid, privateKey, jwk }
}

export const claims = (over: Record<string, unknown> = {}) => ({
  aud: [AUDIENCE],
  iss: `https://${DOMAIN}`,
  email: 'lan@example.com',
  sub: 'someone',
  type: 'app',
  iat: SECONDS - 60,
  nbf: SECONDS - 60,
  exp: SECONDS + 3600,
  ...over,
})
export const token = (
  pair: Pair,
  over: Record<string, unknown> = {},
  kid: string | undefined = pair.kid,
) => new SignJWT(claims(over)).setProtectedHeader({ alg: 'RS256', kid }).sign(pair.privateKey)
export const sent = (jwt: string, more: Record<string, string> = {}) => ({
  ...more,
  'cf-access-jwt-assertion': jwt,
})

export const lines = (spy: ReturnType<typeof vi.spyOn>): Record<string, unknown>[] =>
  spy.mock.calls.map((call: unknown[]) => JSON.parse(String(call[0])))
