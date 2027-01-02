import fastifyCookie from '@fastify/cookie'
import fastifySwagger from '@fastify/swagger'
import Fastify, { type FastifyInstance } from 'fastify'
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { adminRoutes } from './shell/admin'
import {
  authenticated,
  authLimits,
  SESSION_COOKIE,
  publicAuthRoutes,
  sessionRoutes,
  warmDummyHash,
} from './shell/auth'
import { connectionRoutes } from './shell/connections'
import { calendarDayRoutes } from './shell/calendar'
import { hubRoutes, type HubSource } from './shell/hub'
import { reviewCountRoutes } from './shell/review'
import { linkRoutes, linkRegistry } from './shell/links'
import { timelineRoutes } from './shell/events'
import { mentionSource, relatedStageChanges, relationRoutes } from './shell/relations'
import { reminderRoutes } from './shell/reminders'
import { unlinkedRoutes } from './shell/unlinked'
import {
  previewPending,
  refetchFor,
  resourceMatches,
  resourceRestorable,
  resourceRoutes,
  type Previewer,
} from './shell/resources'
import { type OutsidePictures, outsideRoutes } from './shell/outside'
import { migrationRoutes } from './shell/migration'
import { sweepTeams, teamRestorable, teamRoutes } from './shell/teams'
import { tombstoneRoutes } from './shell/tombstones'
import { sweepTrace } from './shell/trace'
import { deletionRoutes, sweepDeletions } from './shell/deletions'
import { acceptFileBodies, photoRoutes, sweepFiles } from './shell/files'
import {
  projectConnections,
  projectLinkable,
  gravesOf,
  projectRestorable,
  projectRoutes,
} from './shell/projects'
import { cityRoutes } from './shell/cities'
import { databaseProbe, type Db } from './platform/db/client'
import type { ApiModule } from './shell/module'
import type { Env } from './platform/config'
import { documentedQuery, documentRefusals } from './platform/http/openapi'
import { type KeysOf, requireAccess } from './platform/http/access'
import { registerGuards } from './platform/http/guards'
import { SECURITY_HEADERS } from './platform/http/headers'
import { handleError } from './platform/http/errors'
import { workLog } from './platform/http/log'
import { serveWeb } from './platform/http/web'
import type { ObjectStore } from './platform/storage'

/** How often the server cleans up, and fetches what waits for it. */
const EVERY_MS = 60_000

/**
 * The app's clock: the wall clock, or, when the environment pins one (`CLOCK_PINNED_AT`), a clock
 * that starts at the pinned instant and runs from there. "Today" and "in 3 days" then come out
 * the same on every run of a test or acceptance stack, while things made during a run still get
 * moments of their own, in order.
 */
function clockFrom(pinnedAt: Date | undefined): () => Date {
  if (pinnedAt === undefined) return () => new Date()
  const startedAt = Date.now()
  return () => new Date(pinnedAt.getTime() + (Date.now() - startedAt))
}

/**
 * The app, built from the modules it is given. `clock` is replaceable for tests. Without a
 * `storage` the server has nowhere to keep files, and photos are off.
 */
export async function buildApp(opts: {
  env: Env
  db: Db
  modules: readonly ApiModule[]
  /** The modules' parts of a person's own day. */
  hub: HubSource
  clock?: () => Date
  storage?: ObjectStore | null
  /** How link cards reach the outside; none, and every resource stays a plain link. */
  previews?: Previewer | null
  /** How a picture from outside is fetched for who asks to see it; none, and it stays a link. */
  pictures?: OutsidePictures | null
  /** Where the keys of Cloudflare Access come from; unset, from Cloudflare. Tests give their own. */
  accessKeys?: KeysOf
}): Promise<FastifyInstance> {
  // Ready before the first sign-in, so no request pays for hashing it.
  await warmDummyHash()

  const app = Fastify({
    logger: false,
    // An address that cannot be read is refused before any hook runs.
    frameworkErrors: (error, req, reply) =>
      handleError(error, req, reply.headers(SECURITY_HEADERS)),
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  app.decorate('db', opts.db)
  app.decorate('env', opts.env)
  app.decorate('clock', opts.clock ?? clockFrom(opts.env.clockPinnedAt))
  app.decorate('storage', opts.storage ?? null)
  app.decorate('previews', opts.previews ?? null)
  app.decorate('pictures', opts.pictures ?? null)

  await app.register(fastifySwagger, {
    openapi: {
      info: { title: 'CTWS API', version: '1' },
      components: {
        securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE } },
      },
    },
    transform: (input) => {
      const out = jsonSchemaTransform({
        ...input,
        schema: { ...input.schema, querystring: documentedQuery(input.schema.querystring) },
      })
      const config = input.route.config
      // Carried to the operation for the refusal pass.
      return {
        ...out,
        schema: {
          ...out.schema,
          ...(config?.rateLimit ? { 'x-rate-limited': true } : {}),
          ...(config?.refusals ? { 'x-refusals': config.refusals } : {}),
          ...(config?.forAccount ? { 'x-for-account': true } : {}),
          ...(config?.privateOnly ? { 'x-private-only': true } : {}),
          ...(config?.teamOnly ? { 'x-team-only': true } : {}),
          ...(config?.ownerOnly ? { 'x-owner-only': true } : {}),
        },
      }
    },
    transformObject: (spec) => documentRefusals(jsonSchemaTransformObject(spec)),
  })

  // Before the guards, so what they refuse has them too.
  app.addHook('onRequest', async (_req, reply) => {
    reply.headers(SECURITY_HEADERS)
  })

  // Before all that can answer.
  requireAccess(app, opts.env.access, opts.accessKeys)

  // CSRF and rate limiting; must precede the routes they guard.
  await registerGuards(app)
  app.decorate('limits', authLimits(app))

  // Before the auth routes, which set and clear the cookie.
  await app.register(fastifyCookie)

  app.setErrorHandler(handleError)

  // What is running, for the status bar's build and for whoever checks a deploy with curl. A store
  // that does not answer is said here but is not the api being down: everything but photos works.
  // Still 200 with the database down: a container failing this check helps nobody bring it back.
  const probe = databaseProbe(opts.db)
  app.get('/api/v1/health', { schema: { hide: true } }, async () => {
    const [database, storage] = await Promise.all([
      probe(),
      app.storage ? app.storage.probe() : ('off' as const),
    ])
    return {
      status: database === 'ok' ? 'ok' : 'degraded',
      version: opts.env.version,
      commit: opts.env.commit ?? null,
      database,
      storage,
    }
  })

  app.get('/api/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger())

  const { modules } = opts
  const registry = linkRegistry(
    [...modules.map((m) => m.linkable), projectLinkable],
    app.clock,
    resourceMatches,
  )
  const connections = new Map([
    ...modules.map((m) => [m.linkable.type, m.connections] as const),
    [projectLinkable.type, projectConnections] as const,
  ])
  const columns = Object.assign({}, ...modules.map((m) => m.projectColumns ?? {}))
  const things = modules.flatMap((m) => m.timelineSources?.(registry) ?? [])
  const sources = [...things, mentionSource(registry, things), relatedStageChanges(registry)]
  const restorables = new Map(
    [
      projectRestorable,
      resourceRestorable(registry),
      teamRestorable,
      ...modules.flatMap((m) => m.restorables?.(registry) ?? []),
    ].map((r) => [r.type, r] as const),
  )
  const goesWith = modules.flatMap((m) => m.goesWithProject ?? [])

  await app.register(
    async (api) => {
      await api.register(publicAuthRoutes)
      await api.register(async (authed) => {
        authenticated(authed)
        acceptFileBodies(authed)
        await authed.register(sessionRoutes)
        await authed.register(photoRoutes, {
          onMissing: (id) => refetchFor(app.db, id, app.clock()),
        })
        await authed.register(outsideRoutes)
        await authed.register(adminRoutes)
        await authed.register(teamRoutes)
        await authed.register(projectRoutes, { columns, goesWith })
        await authed.register(linkRoutes, { registry, sources: connections })
        await authed.register(timelineRoutes, { registry, sources })
        await authed.register(relationRoutes, { registry, graves: gravesOf(goesWith) })
        await authed.register(connectionRoutes, { registry, sources: connections })
        await authed.register(resourceRoutes, { registry })
        await authed.register(reminderRoutes, { registry })
        await authed.register(unlinkedRoutes, {
          registry,
          sources: modules.flatMap((m) => (m.texts ? [m.texts] : [])),
        })
        await authed.register(tombstoneRoutes, { kinds: restorables })
        await authed.register(deletionRoutes, { kinds: restorables })
        await authed.register(migrationRoutes)
        await authed.register(calendarDayRoutes)
        await authed.register(reviewCountRoutes, {
          counters: modules.flatMap((m) => (m.weekCounts ? [m.weekCounts] : [])),
        })
        await authed.register(hubRoutes, { registry, source: opts.hub })
        await authed.register(cityRoutes)
        for (const m of modules) {
          await authed.register(m.routes, { prefix: `/${m.id}`, registry })
        }
      })
    },
    { prefix: '/api/v1' },
  )

  await serveWeb(app, opts.env.webDist, opts.env.publicOrigin)

  const failed = workLog(app.clock)
  /**
   * Does `work` each minute until the app closes, and never twice at once. `atStart`: the first time
   * once the app is ready, which does not wait for it.
   */
  const eachMinute = (name: string, work: () => Promise<unknown>, { atStart = false } = {}) => {
    let isWorking = false
    const start = () => {
      if (isWorking) return
      isWorking = true
      void work()
        .catch((err) => failed(name, err))
        .finally(() => (isWorking = false))
    }
    if (atStart) app.addHook('onReady', async () => start())
    const timer = setInterval(start, EVERY_MS)
    timer.unref()
    app.addHook('onClose', async () => clearInterval(timer))
  }

  // Cards still waiting are fetched a few a minute: what a fetch started at once missed, and
  // the resources from before cards existed.
  const { previews, storage } = app
  if (previews) {
    eachMinute('previews', () => previewPending(app.db, app.storage, previews, app.clock))
  }

  // What can no longer be brought back loses its copy and its names a minute at most after that,
  // and a team is removed.
  eachMinute('deletions', () => sweepDeletions(app.db, app.clock()))
  eachMinute('teams', () => sweepTeams(app.db, app.clock()))
  eachMinute('trace', () => sweepTrace(app.db, app.clock()), { atStart: true })

  // Files let go of are removed a minute at a time. A sweep that fails (the store down) leaves
  // them for the next.
  if (storage) {
    eachMinute('files', () => sweepFiles(app.db, storage, app.clock()))
  }

  return app
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
    env: Env
    /** The current instant; tests pin it. */
    clock: () => Date
    /** Where uploaded files go; `null` when the server has none. */
    storage: ObjectStore | null
    /** How link cards reach the outside; `null` when fetching is off. */
    previews: Previewer | null
    /** How a picture from outside is fetched; `null` when fetching is off. */
    pictures: OutsidePictures | null
  }
}
