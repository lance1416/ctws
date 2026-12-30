import { relationId } from '@ctws/contracts'
import { mentionsIn } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { newId } from '../../platform/db/ids'

const noteRow = z.object({
  type: z.enum(['person', 'organisation']),
  id: z.string(),
  workspaceId: z.string(),
  note: z.string(),
  at: z.coerce.date(),
})

/** How many one insert adds, far below the parameters a statement can have. */
const AT_ONCE = 500

/** Where each kind is, and whether a deleted one leaves its row there. */
const THINGS = [
  ['project', 'projects', true],
  ['task', 'tasks', true],
  ['person', 'people', true],
  ['meeting', 'meetings', true],
  ['reading', 'reading_items', true],
  ['organisation', 'organisations', false],
  ['communication', 'communications', false],
  ['note', 'notes', false],
] as const

/** Whether what `w` mentions is there still, in the same account. */
const isThere = sql.join(
  THINGS.map(
    ([type, table, soft]) => sql`(w.to_type = ${type} and exists (
      select 1 from ${sql.identifier(table)} t
      where t.id = w.to_id and t.workspace_id = w.workspace_id
        ${soft ? sql`and t.deleted_at is null` : sql``}))`,
  ),
  sql` or `,
)

/**
 * Connects what the notes of people and organisations mention: versions before v0.34.7 did not
 * when they saved one. It reads a note as a save does, so the next save finds nothing to change,
 * and it only adds. Run at each start, it finds nothing the second time, and catches what such a
 * version wrote after a step back. Dated when the note's owner was last changed, and not logged:
 * nobody did anything today. A deleted thing took its connections with it, and gets none.
 */
export async function connectOldMentions(db: Db): Promise<number> {
  const notes = rowsOf(
    await db.execute(sql`
      select 'person' as type, id::text, workspace_id::text as "workspaceId", note, updated_at as at
      from people where deleted_at is null and strpos(note, 'ctws://') > 0
      union all
      select 'organisation', id::text, workspace_id::text, note, updated_at
      from organisations where strpos(note, 'ctws://') > 0`),
    noteRow,
  )
  const wanted = notes.flatMap((from) =>
    mentionsIn(from.note)
      .filter((to) => !(to.type === from.type && to.id === from.id))
      .map((to) => ({ from, to })),
  )
  let added = 0
  for (let i = 0; i < wanted.length; i += AT_ONCE) {
    const rows = wanted.slice(i, i + AT_ONCE).map(
      ({ from, to }) => sql`(${newId(relationId)}::uuid, ${from.workspaceId}::uuid,
        ${from.type}, ${from.id}::uuid, ${to.type}, ${to.id}::uuid, ${to.excerpt},
        ${from.at.toISOString()}::timestamptz)`,
    )
    const made = await db.execute(sql`
      insert into relations
        (id, workspace_id, from_type, from_id, to_type, to_id, origin, field, excerpt, created_at)
      select id, workspace_id, from_type, from_id, to_type, to_id, 'mention', 'note', excerpt, at
      from (values ${sql.join(rows, sql`, `)})
        as w(id, workspace_id, from_type, from_id, to_type, to_id, excerpt, at)
      where ${isThere}
      on conflict do nothing
      returning id`)
    added += made.rows.length
  }
  return added
}
