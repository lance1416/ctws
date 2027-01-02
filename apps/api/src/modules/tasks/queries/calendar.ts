import { calendarDate, projectId, taskId, userId, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { localDay } from '../../../platform/db/time'
import { type OfPerson, ofPersonSql, taskOpenSql, visibleTasks } from './scope'

const calendarRow = z.object({
  id: taskId,
  day: calendarDate,
  title: z.string(),
  kind: z.enum(['planned', 'due']),
  projectId,
  projectName: z.string(),
  done: z.boolean(),
  assigneeId: userId.nullable(),
})

export type CalendarRow = z.output<typeof calendarRow>

/**
 * Open tasks by the day they are planned for and the day they are due, which may be two
 * entries for one task; and the deadlines met, which the calendar keeps struck through.
 * A deadline is an instant, so its day is read in the account's zone. A plan for a day gone by,
 * still open, is carried to today, as Today carries it, so the two say the same.
 */
export async function listTaskCalendar(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  range: { from: string; to: string },
  now: Date,
  person?: OfPerson,
): Promise<CalendarRow[]> {
  const today = localDay(now, timezone)
  const result = await q.execute(sql`
    with visible as (
      select t.id, t.title, t.scheduled_on, t.due_at, t.assignee_id, p.id as project_id, p.name as project_name,
             ${taskOpenSql('t')} as open, t.status = 'done' as done
      from tasks t
      join projects p on p.id = t.project_id
      where ${visibleTasks(workspaceId, { task: 't', project: 'p' })}
        and ${ofPersonSql('t', person)}
        and (${taskOpenSql('t')} or t.status = 'done')
    )
    select id, greatest(scheduled_on, ${today}::date) as day, title, 'planned' as kind,
           project_id as "projectId", project_name as "projectName", false as done,
           assignee_id as "assigneeId"
    from visible
    where open and scheduled_on is not null
      and greatest(scheduled_on, ${today}::date) between ${range.from}::date and ${range.to}::date
    union all
    select id, (due_at at time zone ${timezone})::date as day, title,
           'due' as kind, project_id as "projectId", project_name as "projectName", done,
           assignee_id as "assigneeId"
    from visible
    where due_at is not null
      and (due_at at time zone ${timezone})::date
          between ${range.from}::date and ${range.to}::date
    order by day, title
  `)
  return rowsOf(result, calendarRow)
}
