import type { WorkspaceId } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { scoped } from '../../../platform/db/scope'
import { events } from '../../../shell/events'

/** A change reversed this soon was taken back, by the Undo offered with it or at once by hand. */
const TAKEN_BACK_WITHIN = '1 minute'

/**
 * The task log as it stands: a change and the taking back of it are not in it, as if neither had
 * happened. Of a run of changes each reversing the one before, an odd one is left, the last.
 * A table in itself, to be read as `events` is; `only` narrows it, to whole tasks at a time.
 */
export const standingEvents = (workspaceId: WorkspaceId, only: SQL = sql`true`): SQL => sql`(
  select * from (
    select runs.*,
      count(*) over (partition by object_id, type, run) as run_length,
      row_number() over (
        partition by object_id, type, run order by occurred_at desc, id desc
      ) as from_run_end
    from (
      select steps.*,
        count(*) filter (where not reverses) over (
          partition by object_id, type order by occurred_at, id
        ) as run
      from (
        select ev.*,
          coalesce(
            ev.type in ('status_changed', 'scheduled_changed', 'due_changed', 'stage_changed', 'moved')
              and ev.payload -> 'from' = lag(ev.payload -> 'to') over same
              and ev.payload -> 'to' = lag(ev.payload -> 'from') over same
              and ev.occurred_at - lag(ev.occurred_at) over same
                <= ${TAKEN_BACK_WITHIN}::interval,
            false
          ) as reverses
        from events ev
        where ${scoped(events, workspaceId, 'ev')} and ev.object_type = 'task' and ${only}
        window same as (partition by ev.object_id, ev.type order by ev.occurred_at, ev.id)
      ) steps
    ) runs
  ) counted
  where run_length % 2 = 1 and from_run_end = 1
)`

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
