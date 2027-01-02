import { describe, expect, it } from 'vitest'
import { parseEnv } from './config'

const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/d' }

describe('parseEnv', () => {
  it('defaults registration to closed', () => {
    expect(parseEnv(base).authRegistration).toBe('closed')
  })

  it('defaults the auth rate limit to 20 and accepts an override', () => {
    expect(parseEnv(base).authRateLimitMax).toBe(20)
    expect(parseEnv({ ...base, AUTH_RATE_LIMIT_MAX: '500' }).authRateLimitMax).toBe(500)
  })

  it.each(['0', '-1', '1.5', 'abc'])('rejects AUTH_RATE_LIMIT_MAX=%s', (value) => {
    expect(() => parseEnv({ ...base, AUTH_RATE_LIMIT_MAX: value })).toThrow()
  })

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/)
  })

  it('is a dev build unless the image says which release and commit it is', () => {
    expect(parseEnv(base)).toMatchObject({ version: 'dev', commit: undefined })
    expect(parseEnv({ ...base, CTWS_VERSION: 'v0.31.5', CTWS_COMMIT: '1a2b3c4d' })).toMatchObject({
      version: 'v0.31.5',
      commit: '1a2b3c4d',
    })
  })

  it('treats WEB_DIST as optional', () => {
    expect(parseEnv(base).webDist).toBeUndefined()
    expect(parseEnv({ ...base, WEB_DIST: '/app/apps/web/dist' }).webDist).toBe('/app/apps/web/dist')
  })

  it('fetches no link cards unless asked to', () => {
    expect(parseEnv(base).linkCards).toBe(false)
    expect(parseEnv({ ...base, LINK_CARDS: 'true' }).linkCards).toBe(true)
  })

  it('has no teams unless asked to', () => {
    expect(parseEnv(base).teams).toBe(false)
    expect(parseEnv({ ...base, TEAMS: 'true' }).teams).toBe(true)
  })

  it('defaults to secure cookies and accepts COOKIE_SECURE=false', () => {
    expect(parseEnv(base).cookieSecure).toBe(true)
    expect(parseEnv({ ...base, COOKIE_SECURE: 'false' }).cookieSecure).toBe(false)
  })

  // A deployment template that interpolates a password into the URL produces this, and `pg`
  // reports it as a redacted ERR_INVALID_URL from inside a query -- far from the cause.
  it.each([
    'postgres://ctws:ab/cd+ef=@postgres:5432/ctws',
    'postgres://ctws:pw#1@postgres:5432/ctws',
    'postgres://ctws:pw?x@postgres:5432/ctws',
    'not-a-url',
  ])('rejects an unparseable DATABASE_URL %j', (url) => {
    expect(() => parseEnv({ ...base, DATABASE_URL: url })).toThrow(/not a valid URL/)
  })

  it('names the characters that break the URL, so the message is actionable', () => {
    expect(() => parseEnv({ ...base, DATABASE_URL: 'postgres://u:a/b@h:5432/d' })).toThrow(
      /percent-encoded/,
    )
  })

  it.each(['everyone', 'invite'])('rejects AUTH_REGISTRATION=%s', (value) => {
    expect(() => parseEnv({ ...base, AUTH_REGISTRATION: value })).toThrow()
  })
})

describe('PUBLIC_ORIGIN', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/d' }

  it('is unset unless given, and kept as a bare origin', () => {
    expect(parseEnv(base).publicOrigin).toBeUndefined()
    expect(parseEnv({ ...base, PUBLIC_ORIGIN: 'https://ctws.example.com/' }).publicOrigin).toBe(
      'https://ctws.example.com',
    )
    expect(parseEnv({ ...base, PUBLIC_ORIGIN: 'http://10.0.0.5:3000' }).publicOrigin).toBe(
      'http://10.0.0.5:3000',
    )
  })

  it.each([
    'ctws.example.com',
    'ftp://ctws.example.com',
    'https://ctws.example.com/app',
    'https://x.example?a=1',
  ])('refuses %j: an origin and nothing more', (value) => {
    expect(() => parseEnv({ ...base, PUBLIC_ORIGIN: value })).toThrow(/PUBLIC_ORIGIN/)
  })
})

describe('ACCESS_TEAM_DOMAIN and ACCESS_AUD', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/d' }
  const aud = '0123456789abcdef'.repeat(4)
  const access = (domain?: string, tag?: string) =>
    parseEnv({ ...base, ACCESS_TEAM_DOMAIN: domain, ACCESS_AUD: tag }).access

  it('are off when neither is set, or both are empty as compose sends them', () => {
    expect(access()).toBeNull()
    expect(access('', '')).toBeNull()
    expect(access(' ', ' ')).toBeNull()
  })

  it('stop the start when one is alone, and name the other', () => {
    expect(() => access('team.cloudflareaccess.com', '')).toThrow(/but ACCESS_AUD is not/)
    expect(() => access(undefined, aud)).toThrow(/but ACCESS_TEAM_DOMAIN is not/)
  })

  it.each([
    'team.cloudflareaccess.com',
    'https://team.cloudflareaccess.com',
    'https://team.cloudflareaccess.com/',
    '  HTTPS://Team.CloudflareAccess.com// ',
  ])('take the team domain as %j', (domain) => {
    expect(access(domain, ` ${aud.toUpperCase()} `)).toEqual({
      teamDomain: 'team.cloudflareaccess.com',
      audience: aud,
    })
  })

  it.each([
    'team',
    'ctws.example.com',
    'http://team.cloudflareaccess.com',
    'https://team.cloudflareaccess.com/cdn-cgi/access/certs',
    'team.cloudflareaccess.com:8443',
    'team.cloudflareaccess.com.evil.example',
    'evil.example/team.cloudflareaccess.com',
    'me@team.cloudflareaccess.com',
    '"team.cloudflareaccess.com"',
  ])('refuse %j as a team domain', (domain) => {
    expect(() => access(domain, aud)).toThrow(/ACCESS_TEAM_DOMAIN must be/)
  })

  it.each(['f174e90a-fafe-4643-bbbc-4a0ed4fc8415', aud.slice(1), `${aud},${aud}`, `"${aud}"`])(
    'refuse %j as the audience',
    (tag) => {
      expect(() => access('team.cloudflareaccess.com', tag)).toThrow(/ACCESS_AUD must be/)
    },
  )
})
