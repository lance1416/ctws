import { z } from 'zod'

/** An on/off setting, `true` or `false`, `fallback` when unset. */
export const envFlag = (fallback: boolean) =>
  z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true'))

const raw = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  AUTH_REGISTRATION: z.enum(['open', 'closed']).default('closed'),
  // Register and sign-in attempts per email per minute.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  // Sign-in requests per minute for the whole instance.
  AUTH_CEILING: z.coerce.number().int().positive().default(600),
  COOKIE_SECURE: envFlag(true),
  // Whether the page, icon and picture of each resource's link are fetched for its card. Off unless
  // asked for: it has the server visit every site linked to.
  LINK_CARDS: envFlag(false),
  // Whether there are teams. Off closes those that were made, to their members too; they are as they
  // were once it is on again. The days of one that was deleted go on meanwhile, and it is removed
  // after them.
  TEAMS: envFlag(false),
  // Built web app to serve (apps/web/dist). Unset or missing: the API serves no frontend.
  WEB_DIST: z.string().optional(),
  // Where this deploy is reached, `https://ctws.example.com`: the page's share tags name it in
  // full, which link previews require. Never taken from a request's Host, which anyone can set.
  PUBLIC_ORIGIN: z.string().optional(),
  // Cloudflare Access in front of this deploy: its team domain, and the Audience tag of the
  // application. With both, a request without a token of that application gets no answer.
  ACCESS_TEAM_DOMAIN: z.string().optional(),
  ACCESS_AUD: z.string().optional(),
  // An ISO instant the whole server treats as now, for a test or acceptance stack whose "today",
  // "overdue" and "birthday in 3 days" must come out the same on every run. Never set in production.
  CLOCK_PINNED_AT: z.iso.datetime({ offset: true }).optional(),
  // Where the compose `backup` service leaves its dump; the data migration refuses to run without
  // a dump there. Unset: no data migration is attempted (a development database with no old data).
  BACKUPS_DIR: z.string().optional(),
  // A step name that makes the data migration fail on purpose, to rehearse the failure path. Never
  // set in production.
  MIGRATION_FAIL_AT: z.string().optional(),
  // What was built: the release's tag (v0.31.5) and its commit, set by the image's build. A build
  // from a working tree is `dev`.
  CTWS_VERSION: z.string().min(1).default('dev'),
  CTWS_COMMIT: z.string().optional(),
})

export type Env = {
  port: number
  databaseUrl: string
  sessionTtlDays: number
  authRegistration: 'open' | 'closed'
  authRateLimitMax: number
  authCeiling: number
  cookieSecure: boolean
  linkCards: boolean
  teams: boolean
  webDist: string | undefined
  /** The deploy's own origin, without a path or a trailing slash; unset leaves the share tags out. */
  publicOrigin: string | undefined
  /** The Access application whose token each request must have; null asks for none. */
  access: { teamDomain: string; audience: string } | null
  /** The instant the server is pinned to, when it is. */
  clockPinnedAt: Date | undefined
  backupsDir: string | undefined
  migrationFailAt: string | undefined
  /** The release's tag, or `dev`. */
  version: string
  /** The commit it was built from, short, when the build knew it. */
  commit: string | undefined
}

/** `PUBLIC_ORIGIN` as an origin: http(s), a host, no path, query or fragment. */
function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined
  const url = URL.parse(value)
  const bare = url && url.pathname === '/' && !url.search && !url.hash && !url.username
  if (!url || !/^https?:$/.test(url.protocol) || !bare) {
    throw new Error(
      `PUBLIC_ORIGIN must be where the app is reached and nothing more, such as ` +
        `https://ctws.example.com; got ${value}`,
    )
  }
  return url.origin
}

/**
 * Both settings of Cloudflare Access, or neither. Each is checked for its form, because a wrong one
 * would refuse everybody, and the log alone would say why.
 */
function accessOf(domainSetting = '', audienceSetting = ''): Env['access'] {
  const given = domainSetting.trim()
  const audience = audienceSetting.trim().toLowerCase()
  if (!given && !audience) return null
  if (!given || !audience) {
    const [has, lacks] = given
      ? ['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD']
      : ['ACCESS_AUD', 'ACCESS_TEAM_DOMAIN']
    throw new Error(
      `${has} is set but ${lacks} is not. Set both to let in only what came through Cloudflare ` +
        `Access, or neither to switch the check off.`,
    )
  }
  const teamDomain = given
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/\/+$/, '')
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain)) {
    throw new Error(
      `ACCESS_TEAM_DOMAIN must be the team domain of Cloudflare Zero Trust, such as ` +
        `example.cloudflareaccess.com, not the address of this app; got ${given}`,
    )
  }
  if (!/^[0-9a-f]{64}$/.test(audience)) {
    throw new Error(
      'ACCESS_AUD must be the Application Audience (AUD) Tag of the Access application: 64 ' +
        'characters, 0 to 9 and a to f. It is not the ID of the application.',
    )
  }
  return { teamDomain, audience }
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const parsed = raw.parse(source)

  // Otherwise `pg` fails inside the first query with the URL redacted. The usual cause is a
  // password with unencoded URL characters.
  try {
    new URL(parsed.DATABASE_URL)
  } catch {
    throw new Error(
      'DATABASE_URL is not a valid URL. If the password contains / + = # ? @ or :, it must be ' +
        'percent-encoded, or use a URL-safe password such as `openssl rand -hex 32`.',
    )
  }

  return {
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    sessionTtlDays: parsed.SESSION_TTL_DAYS,
    authRegistration: parsed.AUTH_REGISTRATION,
    clockPinnedAt: parsed.CLOCK_PINNED_AT ? new Date(parsed.CLOCK_PINNED_AT) : undefined,
    authRateLimitMax: parsed.AUTH_RATE_LIMIT_MAX,
    authCeiling: parsed.AUTH_CEILING,
    cookieSecure: parsed.COOKIE_SECURE,
    linkCards: parsed.LINK_CARDS,
    teams: parsed.TEAMS,
    webDist: parsed.WEB_DIST || undefined,
    publicOrigin: originOf(parsed.PUBLIC_ORIGIN),
    access: accessOf(parsed.ACCESS_TEAM_DOMAIN, parsed.ACCESS_AUD),
    backupsDir: parsed.BACKUPS_DIR || undefined,
    migrationFailAt: parsed.MIGRATION_FAIL_AT || undefined,
    version: parsed.CTWS_VERSION,
    commit: parsed.CTWS_COMMIT || undefined,
  }
}
