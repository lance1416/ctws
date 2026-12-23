import type { WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { scoped } from '../../platform/db/scope'
import { events, standing } from '../../shell/events'
import { readingItems } from './tables'

/**
 * The items a window left done, read from their change log as it stands and still here: each
 * once, with when in the window it was marked so. One set back before the window ends was not
 * finished in it. What the count and the list of them are both made of.
 */
export const finishedIn = (workspaceId: WorkspaceId, window: { from: Date; to: Date }) => sql`
  select latest.id, latest.at
  from (
    select distinct on (ev.object_id)
      ev.object_id as id, ev.occurred_at as at, ev.payload ->> 'to' as status
    from ${standing(
      sql`
        select * from events ev
        where ${scoped(events, workspaceId, 'ev')}
          and ev.object_type = 'reading'
          and ev.type = 'field_changed'
          and ev.payload ->> 'field' = 'status'`,
      sql`true`,
    )} ev
    where ev.occurred_at >= ${window.from.toISOString()}::timestamptz
      and ev.occurred_at < ${window.to.toISOString()}::timestamptz
    order by ev.object_id, ev.occurred_at desc, ev.id desc
  ) latest
  join reading_items on reading_items.id = latest.id
  where ${scoped(readingItems, workspaceId)} and latest.status = 'done'
`
