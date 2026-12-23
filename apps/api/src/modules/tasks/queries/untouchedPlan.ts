import type { WorkspaceId } from '@ctws/contracts'
import { addDays } from '@ctws/core'
import { sql } from 'drizzle-orm'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { scoped } from '../../../platform/db/scope'
import { ident } from '../../../platform/db/sql'
import { instant as sqlInstant } from '../../../platform/db/time'
import { instantOf } from '../../../platform/zone'
import { events } from '../../../shell/events'
import { migrationReports } from '../../../shell/migration'
import { isLeafSql, TASK_COLUMNS, taskRow } from './rows'
import { visibleTasks } from './scope'
import { standingEvents } from './standing'

/**
 * Wrapping up a day: leaves that were open and planned for it when it ended, and that nothing was
 * done to that day, by the change log in the account's zone. What happens later does not take one
 * out. Each is answered as it is now, so that its day can be changed from there.
 *
 * The upgrade that moved parents' plans down to their subtasks logged nothing. For a day that
 * ended before it, a plan counts only if the log holds it, or the upgrade cannot have written it.
 */
export async function listUntouchedPlan(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  day: string,
) {
  const t0 = sqlInstant(instantOf(`${day}T00:00`, timezone))
  const t1 = sqlInstant(instantOf(`${addDays(day, 1)}T00:00`, timezone))
  /** The log of the task `t`, under the alias `ev`. */
  const own = (ev: string) => sql`
    events ${ident(ev)}
    where ${scoped(events, workspaceId, ev)}
      and ${ident(ev)}.object_type = 'task' and ${ident(ev)}.object_id = t.id`

  const result = await q.execute(sql`
    select ${TASK_COLUMNS}, p.name as "projectName", null as "parentTitle"
    from tasks t
    join projects p on p.id = t.project_id
    -- The first change of each kind since the day ended says what held until then.
    left join lateral (
      select later.payload ->> 'from' as was, later.occurred_at as at from ${own('later')}
        and later.type = 'scheduled_changed' and later.occurred_at >= ${t1}
      order by later.occurred_at, later.id limit 1
    ) replanned on true
    -- The upgrade, where the day ended before it.
    left join lateral (
      select r.ran_at, r.items from migration_reports r
      where ${scoped(migrationReports, workspaceId, 'r')} and r.ran_at >= ${t1}
    ) upgrade on true
    left join lateral (
      select before.payload ->> 'to' as now_on from ${own('before')}
        and before.type = 'scheduled_changed' and before.occurred_at < ${t1}
        and upgrade.ran_at is not null
      order by before.occurred_at desc, before.id desc limit 1
    ) logged on true
    cross join lateral (
      select case
        when logged.now_on is not null then logged.now_on
        when replanned.at is not null then replanned.was
        else t.scheduled_on::text
      end as planned_on
    ) held
    where ${visibleTasks(workspaceId, { task: 't', project: 'p' })}
      and t.created_at < ${t1}
      and held.planned_on = ${day}
      and coalesce((
        select later.payload ->> 'from' from ${own('later')}
          and later.type = 'status_changed' and later.occurred_at >= ${t1}
        order by later.occurred_at, later.id limit 1
      ), t.status) not in ('done', 'cancelled')
      and coalesce((
        select later.type = 'became_parent' from ${own('later')}
          and later.type in ('became_parent', 'became_leaf') and later.occurred_at >= ${t1}
        order by later.occurred_at, later.id limit 1
      ), ${isLeafSql('t')})
      and not exists (
        select 1 from ${standingEvents(workspaceId, sql`ev.object_id = t.id`)} ev
        where ev.occurred_at >= ${t0} and ev.occurred_at < ${t1}
      )
      -- Not proven: nothing logged before the upgrade, and a day it handed down to this place.
      and not (
        upgrade.ran_at is not null
        and not exists (
          select 1 from ${own('ev')}
            and ev.type = 'scheduled_changed' and ev.occurred_at < upgrade.ran_at
        )
        and exists (
          select 1 from jsonb_array_elements(upgrade.items) item
          where item ->> 'section' = 'plannedDatesMoved' and item ->> 'was' = ${day}
            and (
              item ->> 'key' in (
                with recursive up(id) as (
                  select t.parent_id
                  union all
                  select a.parent_id from tasks a join up on a.id = up.id
                )
                select 'planned:' || up.id from up where up.id is not null
              )
              -- Moved since, so where it was is no longer to be read off its parents.
              or exists (
                select 1 from ${own('ev')}
                  and ev.type = 'moved' and ev.occurred_at >= upgrade.ran_at
              )
            )
        )
      )
    order by p.rank, p.id, t.rank, t.id
  `)
  return rowsOf(result, taskRow)
}
