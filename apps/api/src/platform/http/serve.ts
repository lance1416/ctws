import { API_BASE, type Endpoint, type ResponseOf, TEAM_REFUSALS } from '@ctws/contracts'
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from 'fastify'
import { serializerCompiler } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { DomainError } from '../errors'

type Out<S> = S extends z.ZodType ? z.output<S> : unknown

/** A request as the endpoint's schemas parsed it. */
type RequestFor<E extends Endpoint> = FastifyRequest<{
  Params: Out<E['params']>
  Querystring: Out<E['query']>
  Body: Out<E['body']>
}>

type Handler<E extends Endpoint> = (
  req: RequestFor<E>,
  reply: FastifyReply,
) => Promise<ResponseOf<E>>

/** One endpoint and what answers it; the types meet here and are erased for registration. */
export type Served = {
  endpoint: Endpoint
  handler: Handler<Endpoint>
  options: RouteShorthandOptions
}

/**
 * For a route that takes a save of a long text: it tells what it was written from, several texts
 * beside its own, each of any length.
 */
export const LONG_SAVE = { bodyLimit: 8 * 1024 * 1024 }

/**
 * Pairs an endpoint with its handler. The handler returns the success body (nothing for a 204);
 * the status is the endpoint's own unless the handler sets another it declares. A 201 says where
 * the new thing is read, by the endpoint's `location`. One that sends the answer itself returns
 * `reply`, or an empty answer is sent over its own while that is on its way.
 */
export const on = <E extends Endpoint>(
  endpoint: E,
  handler: Handler<E>,
  options: RouteShorthandOptions = {},
): Served => ({ endpoint, handler: handler as unknown as Handler<Endpoint>, options })

declare module 'fastify' {
  interface FastifyContextConfig {
    /** The refusals an operation declares, carried to the OpenAPI pass. */
    refusals?: readonly number[]
    /** The route is for the account, so the workspace that a request names is not read. */
    forAccount?: boolean
    /** The route, or a view of it, does not answer for a team. */
    privateOnly?: boolean
    /** It answers for a team only. */
    teamOnly?: boolean
    /** It answers the owner of the workspace only. */
    ownerOnly?: boolean
  }
  interface FastifyRequest {
    /** The request is for a team; whoever checks the membership sets it. */
    isTeam?: boolean
    /** The person owns the workspace of the request; set there too. */
    isOwner?: boolean
  }
}

/** The endpoint does not say that it answers for a team. */
class PrivateOnlyError extends DomainError {
  constructor() {
    super('forbidden', {
      type: TEAM_REFUSALS.privateOnly,
      title: 'A team does not have this.',
    })
  }
}

/** The endpoint is about a team, and the request is for a private workspace. */
class TeamOnlyError extends DomainError {
  constructor() {
    super('forbidden', {
      type: TEAM_REFUSALS.teamOnly,
      title: 'Only a team has this.',
    })
  }
}

/** The person is in the workspace, and does not own it. */
class OwnerOnlyError extends DomainError {
  constructor() {
    super('forbidden', {
      type: TEAM_REFUSALS.ownerOnly,
      title: 'Only the owner of the team can do this.',
    })
  }
}

/** The schemas of several endpoints at one method and path: any one of theirs, for the document. */
const anyOf = (schemas: z.ZodType[]): z.ZodType =>
  schemas.length === 1 ? schemas[0]! : z.union(schemas as [z.ZodType, z.ZodType])

/**
 * Registers each endpoint at its path from the table. `app` may be mounted under a prefix inside
 * `API_BASE` (a module's id); every endpoint served there must sit under it.
 *
 * Several endpoints may share a method and path when each is a view of one collection, told apart
 * by its query (`?view=`, `?q=`): they become one route that takes any of their queries and hands
 * the request to the first endpoint whose query it matches. The answer is written by that view's
 * own response schema; the route's union of them is only what the document says.
 */
export function serve(app: FastifyInstance, served: readonly Served[]): void {
  const prefix = app.prefix.slice(API_BASE.length)
  const routes = new Map<string, Served[]>()
  for (const one of served) {
    const { method, path } = one.endpoint
    if (!path.startsWith(prefix)) {
      throw new Error(`${method} ${path} is outside ${prefix || 'the API root'}`)
    }
    const key = `${method} ${path}`
    routes.set(key, [...(routes.get(key) ?? []), one])
  }

  for (const views of routes.values()) {
    const [first] = views as [Served, ...Served[]]
    const e = first.endpoint
    const shared = views.length > 1
    if (shared && views.some((v) => !v.endpoint.query || v.endpoint.ok !== e.ok)) {
      throw new Error(`${e.method} ${e.path}: views of one path need a query each and one status`)
    }
    // The workspace is settled before the query is read, so before the view is known.
    const forAccount = e.space === 'account'
    if (views.some((v) => (v.endpoint.space === 'account') !== forAccount)) {
      throw new Error(`${e.method} ${e.path}: views of one path are for the account all or none`)
    }
    const pick = (req: FastifyRequest): Served =>
      views.find((v) => !shared || v.endpoint.query!.safeParse(req.query).success) ?? first
    const url = e.path.slice(prefix.length)
    const serializers = new Map<Served, (data: unknown) => string>()
    for (const v of shared ? views : []) {
      const schema = v.endpoint.response
      if (schema) serializers.set(v, serializerCompiler({ schema, method: e.method, url }))
    }

    const answers = views.flatMap((v) => (v.endpoint.response ? [v.endpoint.response] : []))
    const response: Record<number, z.ZodType> = {}
    if (answers.length > 0) response[e.ok] = anyOf(answers)
    if (answers.length > 0 && e.existing) response[200] = anyOf(answers)
    if (e.ok === 204) response[204] = z.null().describe('No content')
    const queries = views.flatMap((v) => (v.endpoint.query ? [v.endpoint.query] : []))

    app.route({
      ...first.options,
      method: e.method,
      url,
      config: {
        ...first.options.config,
        refusals: [...new Set(views.flatMap((v) => v.endpoint.refusals ?? []))],
        forAccount,
        privateOnly: views.some((v) => !v.endpoint.space),
        teamOnly: views.some((v) => v.endpoint.space === 'team'),
        ownerOnly: views.some((v) => v.endpoint.owner),
      },
      schema: {
        summary: views.map((v) => v.endpoint.summary).join(' '),
        ...(e.hidden ? { hide: true } : {}),
        ...(e.params ? { params: e.params } : {}),
        ...(queries.length > 0 ? { querystring: anyOf(queries) } : {}),
        ...(e.body ? { body: e.body } : {}),
        response,
      },
      handler: async (req, reply) => {
        const picked = pick(req)
        const { endpoint: view, handler } = picked
        if (req.isTeam && !view.space) throw new PrivateOnlyError()
        if (!req.isTeam && view.space === 'team') throw new TeamOnlyError()
        if (!req.isOwner && view.owner) throw new OwnerOnlyError()
        reply.code(view.ok)
        const body = await handler(req as RequestFor<Endpoint>, reply)
        if (view.ok === 204) return reply.send()
        const serializer = serializers.get(picked)
        if (serializer) reply.serializer(serializer)
        if (reply.statusCode === 201 && view.location) {
          reply.header('location', `${API_BASE}${view.location(body as never)}`)
        }
        return body
      },
    })
  }
}
