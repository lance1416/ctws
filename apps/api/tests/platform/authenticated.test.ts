import { api, API_BASE, type Endpoint, TEAM_REFUSALS, WORKSPACE_HEADER } from '@ctws/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withApp } from '../helpers/app'

const PUBLIC = new Set([
  '/api/v1/auth/registration',
  '/api/v1/auth/register',
  '/api/v1/auth/login',
  '/api/v1/auth/reset/look',
  '/api/v1/auth/reset',
  '/api/v1/invitations/look',
])
let ctx: Awaited<ReturnType<typeof withApp>>
type Operation = {
  security?: unknown[]
  parameters?: { name: string; in: string; required?: boolean }[]
  responses: Record<string, { description: string }>
}
let doc: { paths: Record<string, Record<string, Operation>> }

beforeAll(async () => {
  ctx = await withApp()
  doc = (await ctx.app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json()
})
afterAll(async () => {
  await ctx?.stop()
})

const operations = () =>
  Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, op]) => ({ path, method, op })),
  )

describe('the authenticated scope', () => {
  it('covers every documented operation except the public ones', () => {
    const uncovered = operations()
      .filter(({ path, op }) => !PUBLIC.has(path) && !op.security)
      .map(({ method, path }) => `${method} ${path}`)
    expect(uncovered).toEqual([])
  })

  it('says where the workspace of the request is read, and how it is refused', () => {
    const views = Object.values(api).flatMap((group) => Object.values(group) as Endpoint[])
    const keyOf = (method: string, path: string) => `${method.toLowerCase()} ${path}`
    const at = new Map<string, Endpoint[]>()
    for (const e of views) {
      const key = keyOf(e.method, `${API_BASE}${e.path.replace(/:(\w+)/g, '{$1}')}`)
      at.set(key, [...(at.get(key) ?? []), e])
    }
    for (const { path, method, op } of operations()) {
      const key = keyOf(method, path)
      const spaces = at.get(key)!.map((e) => e.space)
      const isOwners = at.get(key)!.some((e) => e.owner)
      const isRead = op.security !== undefined && !spaces.includes('account')
      const header = op.parameters?.find((p) => p.name === WORKSPACE_HEADER)
      const refused = op.responses['403']?.description ?? ''
      expect(
        {
          header: header && { in: header.in, required: header.required },
          member: refused.includes(TEAM_REFUSALS.notAMember),
          private: refused.includes(TEAM_REFUSALS.privateOnly),
          team: refused.includes(TEAM_REFUSALS.teamOnly),
          owner: refused.includes(TEAM_REFUSALS.ownerOnly),
          client: refused.includes('x-ctws-client'),
        },
        key,
      ).toEqual({
        header: isRead ? { in: 'header', required: false } : undefined,
        member: isRead,
        private: isRead && spaces.includes(undefined),
        team: isRead && spaces.includes('team'),
        owner: isOwners,
        client: method !== 'get',
      })
    }
  })

  it('refuses a request without a session before validating it', async () => {
    const open: string[] = []
    for (const { path, method } of operations()) {
      if (PUBLIC.has(path)) continue
      const url = path.replace(/\{[^}]+\}/g, '00000000-0000-7000-8000-000000000000')
      const res = await ctx.app.inject({
        method: method.toUpperCase() as 'GET',
        url,
        headers: { 'x-ctws-client': 'web' },
        // A body no route accepts: an anonymous caller learns nothing about the schema.
        ...(method === 'get' ? {} : { payload: { unexpected: true } }),
      })
      if (res.statusCode !== 401) open.push(`${method} ${path} ${res.statusCode}`)
    }
    expect(open).toEqual([])
  })
})
