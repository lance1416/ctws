import type {
  CommunicationResponse,
  OrganisationId,
  PersonResponse,
  ThreadResponse,
  ThreadRow,
  ThreadsResponse,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { expect } from 'vitest'
import { createOrganisation, createPerson, createProject } from '../../helpers/builders'
import { appWithUser, type Harness } from '../../helpers/harness'

// Thursday 2026-10-22 09:10 in London.
export const NOW = new Date('2026-10-22T08:10:00Z')

export const at = (day: number, hour = 10): string =>
  `2026-10-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`

/** A London account with a law firm, two people (Sarah works at the firm) and a project. */
export async function setup(cleanups: (() => Promise<void>)[]) {
  const ctx = await appWithUser('p@example.com', { clock: () => NOW })
  cleanups.push(ctx.stop)
  await ctx.db.execute(sql`update users set timezone = 'Europe/London'`)
  const harbour = await createOrganisation(ctx, { name: 'Harbour & Lane LLP', type: 'Law firm' })
  const sarah = await createPerson(ctx, { name: 'Sarah Whitfield' })
  const james = await createPerson(ctx, { name: 'James Okoro' })
  await ctx.app.inject({
    method: 'PUT',
    url: `/api/v1/people/${sarah.id}/roles`,
    headers: ctx.authed,
    payload: { roles: [{ organisationId: harbour.id, title: 'Partner' }] },
  })
  const project = await createProject(ctx, 'Find a lawyer')
  return { ctx, harbour, sarah, james, project }
}

export const person = (p: PersonResponse, role?: string) => ({
  type: 'person',
  id: p.id,
  ...(role ? { role } : {}),
})
export const organisation = (id: OrganisationId, role?: string) => ({
  type: 'organisation',
  id,
  ...(role ? { role } : {}),
})

export const call = (
  ctx: Harness,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) =>
  ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: ctx.authed,
    ...(payload ? { payload } : {}),
  })

export async function ok<T>(ctx: Harness, url: string): Promise<T> {
  const res = await call(ctx, 'GET', url)
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as T
}

export const log = (ctx: Harness, body: object) => call(ctx, 'POST', '/communication', body)

/** Records a message and returns it; an email unless the body says otherwise. */
export async function say(ctx: Harness, body: object): Promise<CommunicationResponse> {
  const res = await log(ctx, { direction: 'sent', channel: 'email', ...body })
  expect(res.statusCode, res.body).toBe(201)
  return res.json() as CommunicationResponse
}

export const threads = (ctx: Harness, query = '') =>
  ok<ThreadsResponse>(ctx, `/communication/threads${query ? `?${query}` : ''}`)

export const thread = (ctx: Harness, id: string) =>
  ok<ThreadResponse>(ctx, `/communication/threads/${id}`)

/** The rows of a list, by title. */
export const titles = (list: { threads: ThreadRow[] }) => list.threads.map((t) => t.title)

type Plan = {
  'Relation Name'?: string
  'Actual Rows': number
  'Actual Loops': number
  'Rows Removed by Filter'?: number
  'Rows Removed by Index Recheck'?: number
  Plans?: Plan[]
}

/** The rows of these tables that a plan's scans went through. */
function rowsOfPlan(node: Plan, tables: RegExp): number {
  const own = tables.test(node['Relation Name'] ?? '')
    ? (node['Actual Rows'] +
        (node['Rows Removed by Filter'] ?? 0) +
        (node['Rows Removed by Index Recheck'] ?? 0)) *
      node['Actual Loops']
    : 0
  return (node.Plans ?? []).reduce((sum, child) => sum + rowsOfPlan(child, tables), own)
}

/**
 * What `request` answers, and how many rows of `tables` its queries read, each explained as it was
 * sent: how a test says that a request does not grow with what is stored.
 */
export async function measured<T>(
  ctx: Harness,
  request: () => Promise<T>,
  tables = /^communication/,
) {
  const pool = ctx.db.$client
  const run = pool.query.bind(pool) as (...args: unknown[]) => Promise<{ rows: unknown[] }>
  const sent: { text: string; values: unknown[] }[] = []
  pool.query = ((config: string | { text: string }, values?: unknown[]) => {
    const text = typeof config === 'string' ? config : config.text
    sent.push({ text, values: values ?? [] })
    return run(config, values)
  }) as typeof pool.query
  const answer = await request()
  pool.query = run as typeof pool.query

  let read = 0
  for (const { text, values } of sent.filter((q) => /communication/.test(q.text))) {
    const explained = await run({ text: `explain (analyze, format json) ${text}`, values })
    const [row] = explained.rows as { 'QUERY PLAN': { Plan: Plan }[] }[]
    read += rowsOfPlan(row!['QUERY PLAN'][0]!.Plan, tables)
  }
  return { answer, read }
}
