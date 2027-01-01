import { randomUUID } from 'node:crypto'
import fastifyCookie from '@fastify/cookie'
import { api, endpoint, type Endpoint, type WorkspaceId } from '@ctws/contracts'
import Fastify from 'fastify'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleError } from '../../src/platform/http/errors'
import { on, serve } from '../../src/platform/http/serve'
import { authenticated } from '../../src/shell/auth'
import { ok, send } from '../helpers/deletions'
import { appWithUser, type Harness, secondUser } from '../helpers/harness'
import { addMember, inTeam, makeTeam, removeMember } from '../helpers/teams'

/** A workspace that there is not. */
const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
const NOT_A_MEMBER = 'urn:ctws:problem:not-a-member'
const PRIVATE_ONLY = 'urn:ctws:problem:private-only'

/** The owner of the team, and someone who is not in it. */
let a: Harness
let b: Harness
let T: WorkspaceId

beforeAll(async () => {
  a = await appWithUser('a@example.com')
  b = await secondUser(a, 'b@example.com')
  await ok(a, 'POST', '/projects', { name: 'Mine', color: 'blue' })
  // The team is older than both accounts.
  T = await makeTeam(a, a)
})
afterAll(async () => {
  await a?.stop()
})

const answer = async (who: Harness, url: string) => {
  const res = await send(who, 'GET', url)
  return { status: res.statusCode, headers: { ...res.headers, date: null }, body: res.json() }
}
const refusal = async (who: Harness, method: Endpoint['method'], url: string, payload?: object) => {
  const res = await send(who, method, url, payload)
  return { status: res.statusCode, type: res.json().type }
}
const notAMember = { status: 403, type: NOT_A_MEMBER }

describe('the workspace of a request', () => {
  it('without a header is the private one, also when the team is older', async () => {
    const { projects } = await ok<{ projects: { name: string }[] }>(a, 'GET', '/projects')
    expect(projects.map((p) => p.name)).toEqual(['Inbox', 'Mine'])
  })

  it('may be the private one by name', async () => {
    const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(a, 'GET', '/auth/me')
    const named = inTeam(a, workspaceId)
    expect(await ok(named, 'GET', '/projects')).toEqual(await ok(a, 'GET', '/projects'))
  })

  it('is refused when it is a team that he is not in, as one that never was', async () => {
    const refused = await answer(inTeam(b, T), '/projects')
    expect(refused).toMatchObject({ status: 403, body: { type: NOT_A_MEMBER } })
    expect(refused).toEqual(await answer(inTeam(b, NEVER), '/projects'))
  })

  it('is refused when it is the private one of someone else', async () => {
    const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(a, 'GET', '/auth/me')
    expect(await refusal(inTeam(b, workspaceId), 'GET', '/projects')).toEqual(notAMember)
  })

  it.each(['', 'marsh-lane', `${NEVER}, ${NEVER}`])(
    'is refused when it is no id: "%s"',
    async (v) => {
      expect(await refusal(inTeam(a, v as WorkspaceId), 'GET', '/projects')).toEqual(notAMember)
    },
  )

  it('is refused before the input is read', async () => {
    const wrong = { unexpected: true }
    expect(await refusal(a, 'POST', '/projects', wrong)).toMatchObject({ status: 400 })
    expect(await refusal(inTeam(b, T), 'POST', '/projects', wrong)).toEqual(notAMember)
  })

  it('needs a session first', async () => {
    const nobody = inTeam({ ...a, authed: { 'x-ctws-client': 'web' } }, T)
    expect(await refusal(nobody, 'GET', '/projects')).toEqual({
      status: 401,
      type: 'urn:ctws:problem:session-required',
    })
  })

  it('is the same account on a team page', async () => {
    const me = async (who: Harness) => {
      const { now: _now, ...rest } = await ok(who, 'GET', '/auth/me')
      return rest
    }
    const own = await me(a)
    expect(own.workspaceId).not.toBe(T)
    expect(await me(inTeam(a, T))).toEqual(own)
    expect(await me(inTeam(a, NEVER))).toEqual(own)
  })
})

describe('an endpoint in a team', () => {
  const view = (name: string, space?: 'any' | 'account') =>
    endpoint({
      method: 'GET',
      path: '/things',
      summary: name,
      query: z.object({ view: z.literal(name) }),
      ok: 200,
      response: z.object({ workspaceId: z.string(), homeId: z.string(), teamRole: z.string() }),
      ...(space ? { space } : {}),
    })

  /** An app of the two views, on the accounts of the first. */
  async function appOf(...views: Endpoint[]) {
    const app = Fastify()
    app.setValidatorCompiler(validatorCompiler)
    app.setSerializerCompiler(serializerCompiler)
    app.setErrorHandler(handleError)
    app.decorate('db', a.db)
    app.decorate('env', a.env)
    app.decorate('clock', a.app.clock)
    await app.register(fastifyCookie)
    await app.register(
      async (scope) => {
        authenticated(scope)
        serve(
          scope,
          views.map((v) => on(v, async (req) => req.user as never)),
        )
      },
      { prefix: '/api/v1' },
    )
    await app.ready()
    return app
  }

  it('is refused by the view: one of a path is open and another not', async () => {
    const app = await appOf(view('open', 'any'), view('closed'))
    const get = (who: Harness, name: string) =>
      app.inject({ url: `/api/v1/things?view=${name}`, headers: who.authed })
    const [open, closed] = [await get(inTeam(a, T), 'open'), await get(inTeam(a, T), 'closed')]
    expect([open.statusCode, closed.statusCode]).toEqual([200, 403])
    expect(closed.json()).toMatchObject({ type: PRIVATE_ONLY })
    const { homeId } = (await get(a, 'closed')).json()
    expect(open.json()).toEqual({ workspaceId: T, homeId, teamRole: 'owner' })
    await app.close()
  })

  it('says what the person is in the team', async () => {
    const app = await appOf(view('open', 'any'))
    const d = await secondUser(a, 'd@example.com')
    await addMember(a, T, d)
    const get = async (who: Harness) =>
      (await app.inject({ url: '/api/v1/things?view=open', headers: who.authed })).json()
    expect([await get(d), await get(inTeam(d, T))]).toMatchObject([
      { teamRole: 'owner' },
      { workspaceId: T, teamRole: 'member' },
    ])
    await app.close()
  })

  it('stops at the next request after he was removed', async () => {
    const app = await appOf(view('open', 'any'))
    const c = await secondUser(a, 'c@example.com')
    await addMember(a, T, c)
    const get = () => app.inject({ url: '/api/v1/things?view=open', headers: inTeam(c, T).authed })
    const before = await get()
    await removeMember(a, T, c)
    const after = await get()
    expect([before.statusCode, after.statusCode]).toEqual([200, 403])
    expect(after.json()).toMatchObject({ type: NOT_A_MEMBER })
    await app.close()
  })

  it('is for the account with all the views of its path, or with none', async () => {
    await expect(appOf(view('mine', 'account'), view('open', 'any'))).rejects.toThrow(
      'GET /things: views of one path are for the account all or none',
    )
  })
})

describe('the table of endpoints', () => {
  const WITHOUT_SESSION: Endpoint[] = [
    api.auth.registration,
    api.auth.register,
    api.auth.login,
    api.auth.logout,
  ]
  const ENDPOINTS = Object.values(api)
    .flatMap((group) => Object.values(group) as Endpoint[])
    .filter((e) => !WITHOUT_SESSION.includes(e))

  /** What each answers to a request that no schema of a body takes. */
  const typesOf = async (who: Harness, endpoints: Endpoint[]) => {
    const found: Record<string, string> = {}
    for (const e of endpoints) {
      const url = e.path.replace(/:\w+/g, randomUUID())
      const res = await send(who, e.method, url, e.method === 'GET' ? undefined : { no: 'such' })
      const problem = res.statusCode >= 400 ? res.json() : {}
      found[`${e.method} ${e.path}`] = problem.type ?? String(res.statusCode)
    }
    return found
  }

  it('checks the membership at every endpoint that is not for the account', async () => {
    const types = await typesOf(
      inTeam(a, NEVER),
      ENDPOINTS.filter((e) => e.space !== 'account'),
    )
    const passed = Object.entries(types).filter(([, type]) => type !== NOT_A_MEMBER)
    expect(passed).toEqual([])
  })

  it('answers for the account on any page', async () => {
    const types = await typesOf(
      inTeam(b, NEVER),
      ENDPOINTS.filter((e) => e.space === 'account'),
    )
    expect(Object.keys(types)).toContain('GET /cities')
    expect(Object.values(types)).not.toContain(NOT_A_MEMBER)
  })
})
