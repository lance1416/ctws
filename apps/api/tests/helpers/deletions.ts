import type {
  DeletedResponse,
  DeletionId,
  DeletionsResponse,
  RestoredResponse,
  TaskId,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { expect } from 'vitest'
import type { Harness } from './harness'

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export const send = (ctx: Harness, method: Method, url: string, payload?: object) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })

/** The same, for a step that must succeed. */
export async function ok<T = any>(
  ctx: Harness,
  method: Method,
  url: string,
  payload?: object,
): Promise<T> {
  const res = await send(ctx, method, url, payload)
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300)
  return (res.statusCode === 204 ? null : res.json()) as T
}

/** Deletes a thing that can be brought back, and answers with what does. */
export async function remove(ctx: Harness, url: string): Promise<DeletionId> {
  const { undo } = await ok<DeletedResponse>(ctx, 'DELETE', url)
  expect(undo, url).not.toBeNull()
  return undo!.deletionId
}

export const restore = (ctx: Harness, id: DeletionId) =>
  ok<RestoredResponse>(ctx, 'POST', `/deletions/${id}/restore`)

export const listed = (ctx: Harness, query = '') =>
  ok<DeletionsResponse>(ctx, 'GET', `/deletions${query}`)

export const taskOf = (ctx: Harness, id: TaskId) => ok(ctx, 'GET', `/tasks/${id}`)

/** Every row this workspace's tables hold of these things, but the log of the rows around them. */
export async function rowsOfAll(ctx: Harness, tables: readonly string[]) {
  const out: Record<string, unknown[]> = {}
  for (const table of tables) {
    const { rows } = await ctx.db.execute(
      sql.raw(`select to_jsonb(t) as row from ${table} t order by to_jsonb(t)::text`),
    )
    out[table] = rows.map((r) => (r as { row: unknown }).row)
  }
  return out
}
