import type {
  ConnectBody,
  Connection,
  ConnectionPairResponse,
  ConnectionsResponse,
  ConnectResponse,
  DisconnectResponse,
  ObjectType,
  UndoStep,
} from '@ctws/contracts'
import { expect } from 'vitest'
import type { Harness } from './harness'

/** One thing, as every connection is asked about it. */
export type End = { type: ObjectType; id: string }

async function send<T>(ctx: Harness, url: string, payload: object): Promise<T> {
  const res = await ctx.app.inject({ method: 'POST', url, headers: ctx.authed, payload })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as T
}

/** The answer of a write, whatever it is. */
export const tryPost = (ctx: Harness, url: string, payload: object) =>
  ctx.app.inject({ method: 'POST', url, headers: ctx.authed, payload })

/** Something made through the API, by its id. */
export async function made(ctx: Harness, url: string, payload: object): Promise<string> {
  const res = await tryPost(ctx, url, payload)
  expect(res.statusCode, res.body).toBe(201)
  return (res.json() as { id: string }).id
}

export async function connections(
  ctx: Harness,
  of: End,
  more: Record<string, string> = {},
): Promise<ConnectionsResponse> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/connections?${new URLSearchParams({ ...of, ...more })}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as ConnectionsResponse
}

/** The one row that `of` has for `far`, or none. */
export async function rowOf(
  ctx: Harness,
  of: End,
  far: End,
  more: Record<string, string> = {},
): Promise<Connection | undefined> {
  const { groups } = await connections(ctx, of, { kind: far.type, ...more })
  const rows = groups.flatMap((g) => g.items).filter((i) => i.id === far.id)
  expect(rows.length).toBeLessThanOrEqual(1)
  return rows[0]
}

export const connect = (ctx: Harness, body: Omit<ConnectBody, 'from' | 'to'> & Ends) =>
  send<ConnectResponse>(ctx, '/api/v1/connections', body)

export const disconnect = (ctx: Harness, from: End, to: End) =>
  send<DisconnectResponse>(ctx, '/api/v1/connections/disconnect', { from, to })

export async function undo(ctx: Harness, steps: readonly UndoStep[], status = 204): Promise<void> {
  const res = await tryPost(ctx, '/api/v1/connections/undo', { steps })
  expect(res.statusCode, res.body).toBe(status)
}

export async function pairOf(ctx: Harness, of: End, far: End): Promise<ConnectionPairResponse> {
  const asked = { ...of, withType: far.type, withId: far.id }
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/connections/pair?${new URLSearchParams(asked)}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as ConnectionPairResponse
}

type Ends = { from: End; to: End }
