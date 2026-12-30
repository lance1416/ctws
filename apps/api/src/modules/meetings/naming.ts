import type { MeetingId, ObjectType, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { wholes } from './parts'

/** How many meetings a person attends, a series with all its parts counting once. */
export async function meetingsNaming(
  q: Queryable,
  workspaceId: WorkspaceId,
  who: { type: ObjectType; ids: readonly string[] },
): Promise<number> {
  if (who.type !== 'person') return 0
  const found = await q.execute(sql`
    select distinct m.id::text as id from meeting_attendees a
    join meetings m on m.id = a.meeting_id
    where m.workspace_id = ${workspaceId} and m.deleted_at is null
      and a.person_id in (${sql.join(
        who.ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`)
  const whole = await wholes(q, workspaceId)
  return new Set(rowsOf(found, z.object({ id: z.string() })).map((r) => whole(r.id as MeetingId)))
    .size
}
