import { todayTaskResponse, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { dayStart, localDay } from '../../../platform/db/time'
import { childCountsSql, pathRow, pathSql, TASK_COLUMNS } from './rows'
import { lateSql, type OfPerson, ofPersonSql, taskOpenSql, visibleTasks } from './scope'

const todayRow = pathRow.extend({
  segment: todayTaskResponse.shape.segment,
  children: todayTaskResponse.shape.children,
})
export type TodayTask = z.output<typeof todayRow>

/**
 * Open leaves in unarchived projects that are in progress, planned up to today, or due before
 * tomorrow, except a late one planned for a later day, which waits for that day. Each falls in
 * exactly one segment so no row shows twice: overdue wins, then in progress (what is being done
 * stays there, due today or not), then today's plans and deadlines. A plan from an earlier
 * day stays until it is done; a late one is overdue again instead. Overdue here is late and not
 * yet given a day: a late task planned for today is today's, still saying how late it is.
 *
 * A parent shows only by its own deadline: due today it is a row of today's, missed it is
 * overdue, and it carries its children's counts. Never in progress: its status is its children's,
 * and the child that is in progress is that row.
 */
export async function listToday(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  now: Date,
  person: OfPerson,
): Promise<TodayTask[]> {
  const result = await q.execute(sql`
    with bounds as (
      select
        ${dayStart(now, timezone)} as t0,
        ${dayStart(now, timezone, 1)} as t1,
        ${localDay(now, timezone)} as today
    ),
    picked as (
      select
        ${TASK_COLUMNS},
        p.name as "projectName",
        p.rank as project_rank,
        parent.title as "parentTitle",
        ${pathSql('t')} as path,
        kids.total > 0 as is_parent,
        case
          when ${lateSql('t', sql`b.t0`)}
            and (t.scheduled_on is null or t.scheduled_on < b.today) then 'overdue'
          when t.status = 'in_progress' and kids.total = 0 then 'in_progress'
          else 'today'
        end as segment
      from tasks t
      join projects p on p.id = t.project_id
      join bounds b on true
      left join tasks parent on parent.id = t.parent_id
      cross join lateral (
        select count(*) as total from tasks c where c.parent_id = t.id and c.deleted_at is null
      ) kids
      where ${visibleTasks(workspaceId, { task: 't', project: 'p' })}
        and p.archived_at is null
        and ${ofPersonSql('t', person)}
        and ${taskOpenSql('t')}
        and (
          (
            t.due_at is not null
            and t.due_at < b.t1
            and not (t.due_at < b.t0 and t.scheduled_on is not null and t.scheduled_on > b.today)
          )
          or (
            kids.total = 0
            and (
              (t.scheduled_on is not null and t.scheduled_on <= b.today)
              or t.status = 'in_progress'
            )
          )
        )
    )
    -- Walked only for the parents picked.
    select
      picked.*,
      case when picked.is_parent then ${childCountsSql('picked')} end as children
    from picked
    order by
      case segment when 'overdue' then 0 when 'today' then 1 else 2 end,
      -- Within a segment only that segment's key is non-null.
      case when segment = 'overdue' then "dueAt" end asc,
      case when segment = 'today' then "dueAt" end asc nulls last,
      case when segment = 'in_progress' then "updatedAt" end desc,
      project_rank, rank, id
  `)
  return rowsOf(result, todayRow)
}
