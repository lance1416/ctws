import type { WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { scoped } from '../../platform/db/scope'
import { events } from '../../shell/events'
import { readingItems } from './tables'

/**
 * The items marked done in a window, read from their change log and still here: each once, with
 * the last time in the window it was. What the count and the list of them are both made of.
 */
export const finishedIn = (workspaceId: WorkspaceId, window: { from: Date; to: Date }) => sql`
  select ev.object_id as id, max(ev.occurred_at) as at
  from events ev
  join reading_items on reading_items.id = ev.object_id
  where ${scoped(events, workspaceId, 'ev')}
    and ${scoped(readingItems, workspaceId)}
    and ev.object_type = 'reading'
    and ev.type = 'field_changed'
    and ev.payload ->> 'field' = 'status'
    and ev.payload ->> 'to' = 'done'
    and ev.occurred_at >= ${window.from.toISOString()}::timestamptz
    and ev.occurred_at < ${window.to.toISOString()}::timestamptz
  group by ev.object_id
`
