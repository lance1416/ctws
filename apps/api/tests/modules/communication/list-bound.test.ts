import type { AwaitingRow, LastContact } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import type { Harness } from '../../helpers/harness'
import { at, measured, ok, person, say, setup, threads, titles } from './helpers'

/**
 * The first page of the list is read on every visit, so what it reads goes with what it shows:
 * the page, the threads that wait, the messages a filter meets. Only the total of all threads
 * counts them all, from the threads' index.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const MANY = 20_000
/** The tables that hold what was said; the total of threads is read from their own index. */
const MESSAGES = /^communication(s|_parties)$/

/**
 * `MANY` threads of three emails each, one every 14 minutes from March 2025 into October 2026:
 * some 1,300 of them in the last 30 days.
 */
async function fill(ctx: Harness): Promise<void> {
  await ctx.db.execute(sql`
    with t as materialized (
      select i, gen_random_uuid() as thread from generate_series(1, ${sql.raw(String(MANY))}) i
    ), m as materialized (
      select t.i, j, t.thread, gen_random_uuid() as id,
        '2025-03-01T00:00:00Z'::timestamptz + (t.i * 3 + j) * interval '14 minutes' as at
      from t cross join generate_series(1, 3) j
    ), made as (
      insert into communication_threads (id, workspace_id)
      select t.thread, w.id from t cross join workspaces w
    ), said as (
      insert into communications (id, workspace_id, thread_id, direction, channel, occurred_at,
        subject)
      select m.id, w.id, m.thread, case when m.j = 2 then 'received' else 'sent' end, 'email',
        m.at, 'Thread ' || m.i
      from m cross join workspaces w
    )
    insert into communication_parties (communication_id, position, party_type, address, role)
    select id, 0, 'address', 'n' || i || '@example.org', case when j = 2 then 'from' else 'to' end
    from m`)
  await ctx.db.execute(sql`analyze`)
}

describe('the first page among many threads', () => {
  it('reads what it shows, not everything said', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const old = (n: number, body: object = {}) =>
      say(ctx, {
        parties: [person(sarah, 'to')],
        subject: `Old ${n}`,
        occurredAt: `2024-02-0${n}T10:00:00Z`,
        ...body,
      })
    await old(1, { channel: 'call', parties: [person(sarah)] })
    await old(2)
    const waiting = await say(ctx, {
      parties: [person(sarah, 'to')],
      subject: 'Waiting',
      occurredAt: at(21),
      awaitingReply: true,
      followUpOn: '2026-10-30',
    })
    await fill(ctx)

    const list = (query: string) => measured(ctx, () => threads(ctx, query), MESSAGES)

    const first = await list('limit=50')
    expect(first.answer.total).toBe(MANY + 3)
    expect(titles(first.answer)[0]).toBe('Waiting')
    expect(first.answer.threads).toHaveLength(50)
    expect(first.read).toBeLessThan(2000)

    const next = await list(`limit=50&cursor=${first.answer.page.nextCursor}`)
    expect(next.answer.threads).toHaveLength(50)
    expect(next.read).toBeLessThan(2000)

    const awaited = await list('awaiting=true')
    expect([awaited.answer.total, titles(awaited.answer)]).toEqual([1, ['Waiting']])
    expect(awaited.read).toBeLessThan(50)

    const hers = await list(`with=person:${sarah.id}&limit=50`)
    expect(titles(hers.answer)).toEqual(['Waiting', 'Old 2', 'Old 1'])
    expect(hers.read).toBeLessThan(100)

    const month = await list('channel=call&from=2024-02-01&to=2024-02-29&limit=50')
    expect([month.answer.total, titles(month.answer)]).toEqual([1, ['Old 1']])
    expect(month.read).toBeLessThan(50)

    const view = await measured(
      ctx,
      () => ok<{ awaiting: AwaitingRow[] }>(ctx, '/communication?view=awaiting'),
      MESSAGES,
    )
    expect(view.answer.awaiting.map((r) => r.id)).toEqual([waiting.id])
    expect(view.read).toBeLessThan(50)
    // "Organisations in touch" is under the list: it reads the last 30 days and nothing older.
    const inTouch = await measured(
      ctx,
      () => ok<{ inTouchTotal: number }>(ctx, '/communication?view=overview'),
      MESSAGES,
    )
    expect(inTouch.answer.inTouchTotal).toBe(1)
    expect(inTouch.read).toBeLessThan(5000)

    // The organisations' last contacts have no such limit: they read what was said with someone
    // who has a role, and none of the rest.
    const last = await measured(
      ctx,
      () => ok<{ contacts: LastContact[] }>(ctx, '/communication?view=last-contacts'),
      MESSAGES,
    )
    expect(
      last.answer.contacts.map((c) =>
        c.lastContact.kind === 'meeting' ? null : c.lastContact.communicationId,
      ),
    ).toEqual([waiting.id])
    expect(last.read).toBeLessThan(50)

    // A second person who is on nothing costs nothing.
    const nobody = await createPerson(ctx, { name: 'Nobody Yet' })
    expect((await list(`with=person:${nobody.id}`)).read).toBeLessThan(10)
  }, 60_000)
})
