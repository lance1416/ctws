import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../../../src/platform/db/migrate'
import { migratedTo } from '../../helpers/db'

/**
 * Before v0.34.7 a meeting moved in time or date left its note under the old time. Only a database
 * that holds such notes shows which of them are put back.
 */
const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

describe('the migration that puts detached notes back', () => {
  it('moves a note only where one place is possible, and touches no words', async () => {
    const at = await migratedTo('0064_save_marks')
    stops.push(at.stop)

    const ws = randomUUID()
    await at.db.execute(sql`insert into workspaces (id) values (${ws})`)
    const meeting = async (starts: string, zone: string, rrule: string | null = null) => {
      const id = randomUUID()
      await at.db.execute(sql`
        insert into meetings (id, workspace_id, title, starts_local, time_zone, duration_minutes,
          rrule, first_starts_at)
        values (${id}, ${ws}, 'm', ${starts}, ${zone}, 30, ${rrule}, now())`)
      return id
    }
    const note = async (body: string, on: string, occurrence: string) => {
      await at.db.execute(sql`
        insert into notes (id, workspace_id, title, body, anchor_type, anchor_id, occurrence_id,
          held_at, updated_at)
        values (${randomUUID()}, ${ws}, ${'t ' + body}, ${body}, 'meeting', ${on}, ${occurrence},
          '2026-01-01T00:00:00Z', '2026-02-02T02:02:02Z')`)
    }
    const event = async (on: string, type: string, payload: object) => {
      await at.db.execute(sql`
        insert into events (id, workspace_id, object_type, object_id, type, payload, occurred_at)
        values (${randomUUID()}, ${ws}, 'meeting', ${on}, ${type}, ${JSON.stringify(payload)}, now())`)
    }

    await note('shanghai', await meeting('2026-12-30T15:00', 'Asia/Shanghai'), '2026-12-30T10:00')
    await note('london', await meeting('2027-07-05T09:00', 'Europe/London'), '2027-07-01T09:00')
    await note(
      'new york',
      await meeting('2027-01-04T09:00', 'America/New_York'),
      '2026-12-28T16:00',
    )
    await note('in place', await meeting('2027-01-04T09:00', 'UTC'), '2027-01-04T09:00')
    const two = await meeting('2027-01-05T09:00', 'UTC')
    await note('two a', two, '2027-01-01T09:00')
    await note('two b', two, '2027-01-02T09:00')
    const taken = await meeting('2027-01-06T09:00', 'UTC')
    await note('taken old', taken, '2027-01-01T09:00')
    await note('taken new', taken, '2027-01-06T09:00')
    // The clocks go back at 02:00 on October 31st 2027 and forward on March 28th.
    await note('twice', await meeting('2027-10-31T01:30', 'Europe/London'), '2027-10-30T01:30')
    await note('skipped', await meeting('2027-03-28T01:30', 'Europe/London'), '2027-03-27T01:30')
    await note('offset', await meeting('2027-01-07T09:00', '+05:30'), '2027-01-01T09:00')
    const series = await meeting('2027-01-04T11:00', 'UTC', 'FREQ=WEEKLY;BYDAY=MO')
    await note('series', series, '2027-01-04T10:00')
    const stopped = await meeting('2027-01-04T09:00', 'UTC')
    await note('once a series', stopped, '2027-01-11T09:00')
    await event(stopped, 'field_changed', { field: 'rrule', from: 'FREQ=DAILY', to: null })
    const split = await meeting('2027-01-04T09:00', 'UTC')
    await note('split off', split, '2027-01-11T09:00')
    await event(split, 'created', { to: { title: 'm', continuedFrom: series } })

    const read = async () =>
      (
        await at.db.execute(sql`
          select body, title, updated_at::text as updated, occurrence_id as occurrence,
            to_char(held_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as held
          from notes order by body`)
      ).rows as { body: string; title: string; updated: string; occurrence: string; held: string }[]
    const before = await read()

    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runMigrations(at.connectionString)

    const after = await read()
    const words = (rows: typeof before) => rows.map((r) => [r.body, r.title, r.updated])
    expect(words(after)).toEqual(words(before))
    const changed = after.filter((r, i) => r.occurrence !== before[i]!.occurrence)
    expect(changed.map((r) => [r.body, r.occurrence, r.held])).toEqual([
      ['london', '2027-07-05T09:00', '2027-07-05T08:00Z'],
      ['new york', '2027-01-04T09:00', '2027-01-04T14:00Z'],
      ['shanghai', '2026-12-30T15:00', '2026-12-30T07:00Z'],
    ])
    expect(log.mock.calls.flat()).toContain(
      'repair: moved 3 detached notes of one-off meetings, left 8',
    )
    log.mockRestore()

    await at.migrateRest()
    expect(await read()).toEqual(after)
  })
})
