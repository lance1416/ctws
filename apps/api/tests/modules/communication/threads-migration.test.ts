import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { migratedTo } from '../../helpers/db'
import { countOf } from '../../helpers/fixtures'

/**
 * The move of messages into threads, run on rows as the schema before it held them: reply pairs,
 * the odd states that schema allowed, and parties with no role and no order.
 */
const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const WORKSPACE = id(1)
const OTHER_WORKSPACE = id(2)
const [LENA, JAMES, PRIYA] = [id(11), id(12), id(13)]
const [ACME, FIRM] = [id(21), id(22)]

type Old = {
  workspace?: string
  direction?: 'sent' | 'received'
  channel?: string
  /** Day of October 2026. */
  day?: number
  awaiting?: boolean
  followUpOn?: string
  repliedBy?: number
  replyTo?: number
  people?: string[]
  organisations?: string[]
}

async function before() {
  const at = await migratedTo('0059_unlinked_dismissed')
  stops.push(at.stop)
  await at.db.execute(sql`insert into workspaces (id) values (${WORKSPACE}), (${OTHER_WORKSPACE})`)

  const add = async (n: number, old: Old = {}) => {
    const when = `2026-10-${String(old.day ?? 1).padStart(2, '0')}T10:00:00Z`
    await at.db.execute(sql`
      insert into communications (id, workspace_id, direction, channel, occurred_at,
        awaiting_reply, follow_up_on, replied_by, reply_to, created_at, updated_at)
      values (${id(n)}, ${old.workspace ?? WORKSPACE}, ${old.direction ?? 'sent'},
        ${old.channel ?? 'email'}, ${when}, ${old.awaiting ?? false}, ${old.followUpOn ?? null},
        ${old.repliedBy ? id(old.repliedBy) : null}, ${old.replyTo ? id(old.replyTo) : null},
        ${when}, ${when})`)
    for (const [type, ids] of [
      ['person', old.people ?? []],
      ['organisation', old.organisations ?? []],
    ] as const) {
      for (const party of ids) {
        await at.db.execute(sql`
          insert into communication_parties (communication_id, party_type, party_id)
          values (${id(n)}, ${type}, ${party})`)
      }
    }
  }

  const rows = async <T>(query: ReturnType<typeof sql>) => (await at.db.execute(query)).rows as T[]
  /** The messages of each thread, as their numbers, by date. */
  const threads = async () =>
    (
      await rows<{ ids: string[] }>(sql`
        select array_agg(id::text order by occurred_at, id) as ids
        from communications group by thread_id order by min(id::text)`)
    ).map((r) => r.ids.map((x) => Number(x.slice(-12))))
  const partiesOf = async (n: number) =>
    (
      await rows<{ party: string; role: string | null; position: number }>(sql`
        select party_id::text as party, role, position from communication_parties
        where communication_id = ${id(n)} order by position`)
    ).map((r) => [r.party, r.role])
  /** What waits by the new rule: a thread's last message, sent and asking. */
  const waiting = async () =>
    (
      await rows<{ id: string; on: string | null }>(sql`
        select id::text as id, follow_up_on::text as on from (
          select distinct on (thread_id) * from communications
          order by thread_id, occurred_at desc, id desc) last
        where direction = 'sent' and awaiting_reply order by 1`)
    ).map((r) => [Number(r.id.slice(-12)), r.on])

  return { ...at, add, rows, threads, partiesOf, waiting }
}

describe('messages move into threads', () => {
  it('puts a pair, and a longer chain, in one thread and everything else in its own', async () => {
    const old = await before()
    await old.add(100, { day: 1, repliedBy: 101, people: [LENA] })
    await old.add(101, { day: 2, direction: 'received', replyTo: 100, people: [LENA] })
    // A reply turned into a sent message, then answered again: three in a row.
    await old.add(110, { day: 3, repliedBy: 111, people: [JAMES] })
    await old.add(111, { day: 4, replyTo: 110, repliedBy: 112, people: [JAMES] })
    await old.add(112, { day: 5, direction: 'received', replyTo: 111, people: [JAMES] })
    await old.add(120, { day: 6, people: [LENA] })

    await old.migrateRest()

    expect(await old.threads()).toEqual([[100, 101], [110, 111, 112], [120]])
    expect(await countOf(old.db, 'communication_threads')).toBe(3)
    expect(await countOf(old.db, 'communications')).toBe(6)
    expect(await countOf(old.db, 'communication_parties')).toBe(6)
  })

  it('gives a reply whose message was deleted, or is another workspace’s, its own thread', async () => {
    const old = await before()
    await old.add(100, { direction: 'received', replyTo: 999, people: [LENA] })
    await old.add(110, { workspace: OTHER_WORKSPACE, people: [LENA] })
    await old.add(111, { direction: 'received', replyTo: 110, people: [LENA] })

    await old.migrateRest()

    expect(await old.threads()).toEqual([[100], [110], [111]])
  })

  it('keeps waiting exactly what waited, on the same days', async () => {
    const old = await before()
    await old.add(100, { day: 1, awaiting: true, followUpOn: '2026-10-06', people: [LENA] })
    // Answered, then set to wait again: the old rule did not count it, even dated after the answer.
    await old.add(110, { day: 9, awaiting: true, followUpOn: '2026-10-14', repliedBy: 111 })
    await old.add(111, { day: 8, direction: 'received', replyTo: 110 })
    // A reply turned into a waiting message but dated before the one it answered: it is not the
    // last of the pair, so it takes a thread of its own to go on waiting.
    await old.add(120, { day: 12, repliedBy: 121 })
    await old.add(121, { day: 11, replyTo: 120, awaiting: true, followUpOn: '2026-10-16' })
    // A reply that waits and is the last: it stays in its pair.
    await old.add(130, { day: 13, repliedBy: 131 })
    await old.add(131, { day: 14, replyTo: 130, awaiting: true, followUpOn: '2026-10-19' })
    // Nobody is left on it.
    await old.add(140, { day: 15 })

    await old.migrateRest()

    expect(await old.waiting()).toEqual([
      [100, '2026-10-06'],
      [121, '2026-10-16'],
      [131, '2026-10-19'],
    ])
    expect(await old.threads()).toEqual([[100], [111, 110], [120], [121], [130, 131], [140]])
    expect(await countOf(old.db, 'communications where awaiting_reply')).toBe(3)
  })

  it('gives a role only where it is certain, people first', async () => {
    const old = await before()
    await old.add(100, { people: [LENA, JAMES], organisations: [ACME] })
    await old.add(101, { organisations: [ACME, FIRM] })
    await old.add(102, { direction: 'received', people: [LENA], organisations: [ACME] })
    await old.add(103, { direction: 'received', people: [PRIYA, LENA] })
    await old.add(104, { direction: 'received', organisations: [FIRM] })
    await old.add(105, { direction: 'received', organisations: [FIRM, ACME] })
    await old.add(106, { channel: 'call', people: [LENA], organisations: [ACME] })

    await old.migrateRest()

    expect(await old.partiesOf(100)).toEqual([
      [LENA, 'to'],
      [JAMES, 'to'],
      [ACME, null],
    ])
    expect(await old.partiesOf(101)).toEqual([
      [ACME, 'to'],
      [FIRM, 'to'],
    ])
    expect(await old.partiesOf(102)).toEqual([
      [LENA, 'from'],
      [ACME, null],
    ])
    expect(await old.partiesOf(103)).toEqual([
      [LENA, null],
      [PRIYA, null],
    ])
    expect(await old.partiesOf(104)).toEqual([[FIRM, 'from']])
    expect(await old.partiesOf(105)).toEqual([
      [ACME, null],
      [FIRM, null],
    ])
    expect(await old.partiesOf(106)).toEqual([
      [LENA, null],
      [ACME, null],
    ])
    expect(await countOf(old.db, 'communications where me_as is not null')).toBe(0)
  })

  it('rolls everything back when its own check fails, and ends the log saying so', async () => {
    const old = await before()
    await old.add(100, { people: [LENA] })
    // Two messages that answer each other have no first one: no thread can be made for them.
    await old.add(110, { replyTo: 111 })
    await old.add(111, { replyTo: 110 })

    // The script the image runs before it starts the server.
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/platform/db/migrate.ts'], {
      cwd: join(import.meta.dirname, '../../..'),
      env: { ...process.env, DATABASE_URL: old.connectionString },
      encoding: 'utf8',
    })
    expect(run.status).toBe(1)
    expect(run.stderr.trimEnd().split('\n').slice(-4)).toEqual([
      'The database upgrade stopped. Nothing was changed.',
      'What failed: communication threads: a message has no thread',
      `Records: communications, at most 20 shown: ${id(110)}, ${id(111)}`,
      'The version you ran before still works on this database: set IMAGE back to it and deploy again.',
    ])

    const columns = await old.rows<{ column_name: string }>(sql`
      select column_name from information_schema.columns
      where table_name = 'communications' and column_name in ('thread_id', 'reply_to')`)
    expect(columns).toEqual([{ column_name: 'reply_to' }])
    expect(await countOf(old.db, 'communications')).toBe(3)
    expect(
      await countOf(old.db, "information_schema.tables where table_name = 'communication_threads'"),
    ).toBe(0)
  })
})
