import { type ProjectMovementResponse, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { scoped } from '../../../platform/db/scope'
import { dayStart, localDay, weekStart } from '../../../platform/db/time'
import { events } from '../../../shell/events'
import { isPersonLeftSql } from '../../../shell/members'
import { unarchivedProjects } from '../../../shell/projects'
import { lateSql, taskOpenSql } from './scope'
import { statusChanges } from './standing'

const movementRow = z.object({
  projectId: z.string(),
  doneThisWeek: z.coerce.number(),
  remaining: z.coerce.number(),
  inProgress: z.coerce.number(),
  done: z.coerce.number(),
  counted: z.coerce.number(),
  overdue: z.coerce.number(),
  lastActivityOn: z.string().nullable(),
  quietDays: z.coerce.number().nullable(),
  nextDueOn: z.string().nullable(),
})

/**
 * How each unarchived project moved: finished this week, still open, under way, its progress,
 * overdue, and how long since its last logged change (the event log, so a reorder does not count).
 * Finished, open, under way and progress count leaves only: a parent closes with its last child,
 * and is not one more thing done. Weeks and days are the account's. The projects are the
 * shell's; the counts are this module's, one row per project.
 */
export async function listProjectMovement(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  now: Date,
): Promise<ProjectMovementResponse[]> {
  const thisWeek = weekStart(now, timezone)
  const today = localDay(now, timezone)
  const todayStarts = dayStart(now, timezone)
  const projects = await unarchivedProjects(q, workspaceId)
  if (projects.length === 0) return []
  const inWeek = sql`ev.occurred_at >= ${thisWeek}`
  const changedThisWeek = sql`ev.object_id in (
    select since.object_id from events since
    -- Only a task that is done now is counted as finished: the others' logs are not read.
    join tasks done_now on done_now.id = since.object_id
      and done_now.status = 'done' and done_now.deleted_at is null
    where ${scoped(events, workspaceId, 'since')}
      and since.type in ('status_changed', 'created') and since.occurred_at >= ${thisWeek})`
  const ids = sql`array[${sql.join(
    projects.map((p) => sql`${p.id}`),
    sql`, `,
  )}]::uuid[]`

  // One pass over the projects' tasks for every count: asked project by project, each column
  // reads the tasks, and the changes finished this week, again.
  const result = await q.execute(sql`
    with closed as (
      select ev.object_id from ${statusChanges(workspaceId, inWeek, changedThisWeek)} ev
      where ${scoped(events, workspaceId, 'ev')}
        and ev.period and ev.is_last and ev.payload ->> 'to' = 'done'
    ),
    live as (
      select t.* from tasks t
      where t.project_id = any(${ids}) and t.deleted_at is null
    ),
    parents as (
      select distinct child.parent_id as id from tasks child
      where child.parent_id is not null and child.deleted_at is null
    ),
    counts as (
      select
        live.project_id,
        -- Finished this week as the review counts it.
        count(*) filter (where leaf and live.status = 'done' and closed.object_id is not null)
          as done_week,
        count(*) filter (where leaf and ${taskOpenSql('live')}) as remaining,
        count(*) filter (where leaf and live.status = 'in_progress') as in_progress,
        count(*) filter (where leaf and live.status = 'done') as done,
        count(*) filter (where leaf and live.status not in ('backlog', 'cancelled')) as counted,
        count(*) filter (where ${lateSql('live', todayStarts)}) as overdue,
        min(live.due_at) filter (where ${taskOpenSql('live')} and live.due_at >= ${todayStarts})
          as next_due
      from live
      left join parents on parents.id = live.id
      left join (select distinct object_id from closed) closed on closed.object_id = live.id
      cross join lateral (select parents.id is null as leaf) is_leaf
      group by live.project_id
    ),
    -- The day of each project's last logged change; that a person left is none to the project.
    activity as (
      select ev_t.project_id, (max(ev.occurred_at) at time zone ${timezone})::date as day
      from events ev
      join tasks ev_t on ev_t.id = ev.object_id and ev.object_type = 'task'
      where ev_t.project_id = any(${ids}) and not ${isPersonLeftSql('ev')}
      group by ev_t.project_id
    )
    select
      m.project_id as "projectId",
      coalesce(counts.done_week, 0) as "doneThisWeek",
      coalesce(counts.remaining, 0) as remaining,
      coalesce(counts.in_progress, 0) as "inProgress",
      coalesce(counts.done, 0) as done,
      coalesce(counts.counted, 0) as counted,
      coalesce(counts.overdue, 0) as overdue,
      activity.day as "lastActivityOn",
      ${today} - activity.day as "quietDays",
      ((counts.next_due at time zone ${timezone})::date) as "nextDueOn"
    from unnest(${ids}) as m(project_id)
    left join counts on counts.project_id = m.project_id
    left join activity on activity.project_id = m.project_id
  `)
  const moved = new Map(rowsOf(result, movementRow).map((r) => [r.projectId, r]))

  // The projects' own order, the one the rail and the project list use, so one project is in one
  // place everywhere.
  return projects.map((p) => {
    const r = moved.get(p.id)!
    return {
      projectId: p.id,
      projectName: p.name,
      doneThisWeek: r.doneThisWeek,
      remaining: r.remaining,
      inProgress: r.inProgress,
      done: r.done,
      counted: r.counted,
      overdue: r.overdue,
      lastActivityOn: r.lastActivityOn,
      quietDays: r.quietDays,
      nextDueOn: r.nextDueOn,
    }
  })
}
