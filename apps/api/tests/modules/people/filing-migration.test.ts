import { randomUUID } from 'node:crypto'
import { sortKey } from '@ctws/core/sort-key'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { migratedTo } from '../../helpers/db'

/** Before v0.34.7 some Latin initials were filed under "#", and the key is stored. */
const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

describe('the migration that files Latin letters', () => {
  it('gives each the key the app would give it now, and leaves the others', async () => {
    const at = await migratedTo('0066_break_folder_loops')
    stops.push(at.stop)

    const ws = randomUUID()
    await at.db.execute(sql`insert into workspaces (id) values (${ws})`)
    const names: [given: string, family: string | null][] = [
      ['Ø', null],
      ['A', 'Ørsted'],
      ['A', 'øster'],
      ['A', 'Œuvre'],
      ['A', 'Łukasz'],
      ['A', 'Đặng'],
      ['A', 'Ðon'],
      ['A', 'Æbel'],
      ['A', 'ßen'],
      ['A', 'Þórsson'],
      ['A', 'Ħal'],
      ['Ａiko', null],
      ['A', 'ｚeta'],
      ['3M', null],
      ['A', 'Ωmega'],
      ['Ørjan', ''],
    ]
    for (const [given, family] of names) {
      await at.db.execute(sql`
        insert into people (id, workspace_id, name, given_name, family_name, sort_key)
        values (${randomUUID()}, ${ws}, ${given}, ${given}, ${family}, '#')`)
    }

    await at.migrateRest()

    const { rows } = await at.db.execute(
      sql`select given_name, family_name, sort_key from people order by name`,
    )
    expect(rows).toHaveLength(names.length)
    for (const r of rows) {
      const parts = {
        givenName: r.given_name as string,
        middleName: null,
        familyName: r.family_name as string | null,
      }
      expect([parts.familyName ?? parts.givenName, r.sort_key]).toEqual([
        parts.familyName ?? parts.givenName,
        sortKey(parts),
      ])
    }
  })
})
