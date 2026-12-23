import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { migratedTo } from '../helpers/db'

/** A link added while fetching was off was marked as having no card, without ever being read. */

const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const link = (n: number) =>
  sql`${id(n)}, ${id(1)}, 'project', ${id(2)}, ${`https://example.org/${n}`}, ${`a${n}`}, now()`

/** The database as a release left it, then upgraded by the script's own migrations. */
async function upgradedFrom(
  tag: string,
  fill: (at: Awaited<ReturnType<typeof migratedTo>>) => Promise<unknown>,
) {
  const at = await migratedTo(tag)
  stops.push(at.stop)
  await at.db.execute(sql`insert into workspaces (id) values (${id(1)})`)
  await fill(at)
  await at.migrateRest()
  const rows = await at.db.execute(sql`select preview_state as s from resources order by rank`)
  return rows.rows.map((r) => r.s)
}

describe('links never read', () => {
  it('saved by v0.32.12, which made no cards, all wait to be read', async () => {
    const states = await upgradedFrom('0050_nested_folders', (at) =>
      at.db.execute(sql`
        insert into resources (id, workspace_id, owner_type, owner_id, url, rank, created_at)
        values (${link(3)}), (${link(4)})`),
    )
    expect(states).toEqual(['pending', 'pending'])
  })

  it('saved by v0.33.1 with cards off wait again, and a card already read stays', async () => {
    const states = await upgradedFrom('0062_communication_date_order', (at) =>
      at.db.execute(sql`
        insert into resources (id, workspace_id, owner_type, owner_id, url, rank, created_at,
          preview_state, preview_title)
        values (${link(3)}, 'none', null), (${link(4)}, 'done', 'Read'),
          (${link(5)}, 'pending', null)`),
    )
    expect(states).toEqual(['pending', 'done', 'pending'])
  })
})
