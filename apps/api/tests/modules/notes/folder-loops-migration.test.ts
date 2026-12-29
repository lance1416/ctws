import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { migratedTo } from '../../helpers/db'

/**
 * Before v0.34.7 two moves at once could put folders in each other, out of sight. Only a database
 * that holds such a loop shows that it is opened.
 */
const stops: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

describe('the migration that opens loops of folders', () => {
  it('puts the latest moved one at the top, under a free name, and moves no other', async () => {
    const at = await migratedTo('0065_keep_moves_and_reattach_notes')
    stops.push(at.stop)

    const ws = randomUUID()
    await at.db.execute(sql`insert into workspaces (id) values (${ws})`)
    const folder = async (name: string, parent: string | null = null, edited = '2026-01-01') => {
      const id = randomUUID()
      await at.db.execute(sql`
        insert into note_folders (id, workspace_id, name, parent_id, updated_at)
        values (${id}, ${ws}, ${name}, ${parent}, ${edited})`)
      return id
    }
    const put = (id: string, parent: string) =>
      at.db.execute(sql`update note_folders set parent_id = ${parent} where id = ${id}`)

    const top = await folder('Alpha')
    const under = await folder('Child', top)
    const a = await folder('One', null, '2026-03-01')
    // Its name is taken at the top, so it takes the next one.
    const b = await folder('Alpha', a, '2026-04-01')
    await put(a, b)
    const inLoop = await folder('Held', a)
    // Left as its own parent, as deleting one of a pair did.
    const self = await folder('Own')
    await put(self, self)

    await at.migrateRest()

    const { rows } = await at.db.execute(sql`select id, parent_id, name from note_folders`)
    const now = new Map(rows.map((r) => [r.id, [r.parent_id, r.name]]))
    expect(now.get(top)).toEqual([null, 'Alpha'])
    expect(now.get(under)).toEqual([top, 'Child'])
    expect(now.get(b)).toEqual([null, 'Alpha 2'])
    expect(now.get(a)).toEqual([b, 'One'])
    expect(now.get(inLoop)).toEqual([a, 'Held'])
    expect(now.get(self)).toEqual([null, 'Own'])
  })
})
