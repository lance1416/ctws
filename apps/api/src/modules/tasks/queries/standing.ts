import type { WorkspaceId } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { scoped } from '../../../platform/db/scope'
import { events, standing } from '../../../shell/events'

/** A task made already done or dropped took that status then, from none. */
const MADE_CLOSED = sql`ev.type = 'created'
  and ev.payload -> 'to' ->> 'status' in ('done', 'cancelled')`

/**
 * The task log as it stands (see `standing`), where making a task done or dropped is a status
 * change too. `only` narrows it, to whole tasks at a time.
 */
export const standingEvents = (workspaceId: WorkspaceId, only: SQL = sql`true`): SQL =>
  standing(
    sql`
      select ev.id, ev.workspace_id, ev.object_type, ev.object_id, ev.occurred_at, ev.by_id,
        case when ${MADE_CLOSED} then 'status_changed' else ev.type end as type,
        case when ${MADE_CLOSED}
          then jsonb_build_object('from', null, 'to', ev.payload -> 'to' -> 'status')
          else ev.payload
        end as payload
      from events ev
      where ${scoped(events, workspaceId, 'ev')} and ev.object_type = 'task' and ${only}`,
    sql`ev.type in ('status_changed', 'scheduled_changed', 'due_changed', 'stage_changed', 'moved')`,
  )

/**
 * The status changes as the log stands, each saying whether it is the task's last of its period;
 * `period` is what the changes of one period have alike, said of `ev`. By that one alone a period
 * has a task as finished (it is to done) or dropped (to cancelled): reopened before the period
 * ends, it was neither; reopened after, it still was.
 */
export const statusChanges = (workspaceId: WorkspaceId, period: SQL, only?: SQL): SQL => sql`(
  select ev.*, ${period} as period,
    row_number() over (
      partition by ev.object_id, ${period} order by ev.occurred_at desc, ev.id desc
    ) = 1 as is_last
  from ${standingEvents(workspaceId, only)} ev
  where ${scoped(events, workspaceId, 'ev')} and ev.type = 'status_changed'
)`
