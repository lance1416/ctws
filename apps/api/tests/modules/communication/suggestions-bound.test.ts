import type { ThreadChoicesResponse, ThreadSuggestionResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import type { Harness } from '../../helpers/harness'
import { at, ok, person, say, setup } from './helpers'

/**
 * A suggestion is asked for while a message is typed, so what it reads must not grow with the
 * number of threads: it goes by the parties and the subject.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const MANY = 20_000

/** `MANY` threads of one email each, to addresses nothing else in the test names. */
async function fill(ctx: Harness): Promise<void> {
  await ctx.db.execute(sql`
    with n as (
      select i, gen_random_uuid() as thread, gen_random_uuid() as message
      from generate_series(1, ${sql.raw(String(MANY))}) i
    ), made as (
      insert into communication_threads (id, workspace_id)
      select n.thread, w.id from n cross join workspaces w
    ), sent as (
      insert into communications (id, workspace_id, thread_id, direction, channel, occurred_at,
        subject)
      select n.message, w.id, n.thread, 'sent', 'email',
        '2026-09-01T00:00:00Z'::timestamptz + n.i * interval '1 minute', 'Thread ' || n.i
      from n cross join workspaces w
    )
    insert into communication_parties (communication_id, position, party_type, address, role)
    select n.message, 0, 'address', 'n' || n.i || '@example.org', 'to' from n`)
  await ctx.db.execute(sql`analyze`)
}

type Plan = {
  'Relation Name'?: string
  'Actual Rows': number
  'Actual Loops': number
  'Rows Removed by Filter'?: number
  'Rows Removed by Index Recheck'?: number
  Plans?: Plan[]
}

/** The rows of this module's tables that a plan's scans went through. */
function rowsOfPlan(node: Plan): number {
  const own = node['Relation Name']?.startsWith('communication')
    ? (node['Actual Rows'] +
        (node['Rows Removed by Filter'] ?? 0) +
        (node['Rows Removed by Index Recheck'] ?? 0)) *
      node['Actual Loops']
    : 0
  return (node.Plans ?? []).reduce((sum, child) => sum + rowsOfPlan(child), own)
}

/** What `request` answers, and how many rows its queries read, each explained as it was sent. */
async function measured<T>(ctx: Harness, request: () => Promise<T>) {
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
    read += rowsOfPlan(row!['QUERY PLAN'][0]!.Plan)
  }
  return { answer, read }
}

describe('a suggestion among many threads', () => {
  it('reads by the parties and the subject, not every thread', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const make = (subject: string, day: number) =>
      say(ctx, { parties: [person(sarah, 'to')], subject, occurredAt: at(day) })
    const fees = await make('Fees', 1)
    await make('Deposit', 3)
    const loose = await make('Re: Fees', 5)
    await fill(ctx)

    const one = await measured(ctx, () =>
      ok<ThreadSuggestionResponse>(
        ctx,
        `/communication/suggestions/thread?subject=Fwd%3A+FEES&parties=person:${sarah.id}`,
      ),
    )
    expect(one.answer.thread?.id).toBe(loose.threadId)
    expect(one.read).toBeLessThan(100)

    const byAddress = await measured(ctx, () =>
      ok<ThreadSuggestionResponse>(
        ctx,
        '/communication/suggestions/thread?subject=Re%3A+Thread+7&parties=address:N7@example.org',
      ),
    )
    expect(byAddress.answer.thread?.title).toBe('Thread 7')
    expect(byAddress.read).toBeLessThan(100)

    const choices = await measured(ctx, () =>
      ok<ThreadChoicesResponse>(ctx, `/communication/suggestions/threads?messageId=${loose.id}`),
    )
    expect(choices.answer.sameParty.map((c) => [c.thread.id, c.sameSubject])[0]).toEqual([
      fees.threadId,
      true,
    ])
    expect(choices.answer.sameParty.map((c) => c.thread.title)).toEqual(['Fees', 'Deposit'])
    expect(choices.answer.others).toHaveLength(20)
    expect(choices.answer.others[0]!.thread.title).toBe(`Thread ${MANY}`)
    expect(choices.read).toBeLessThan(500)
  })
})
