import { type ProjectMovementResponse, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { scoped } from '../../../platform/db/scope'
import { dayStart, localDay, weekStart } from '../../../platform/db/time'
import { events } from '../../../shell/events'
import { unarchivedProjects } from '../../../shell/projects'
import { isLeafSql } from './rows'
import { lateSql, openTaskCountSql, taskOpenSql } from './scope'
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
  const project = sql`m.project_id`

  const inWeek = sql`ev.occurred_at >= ${thisWeek}`
  const changedThisWeek = sql`ev.object_id in (
    select since.object_id from events since
    where ${scoped(events, workspaceId, 'since')}
      and since.type = 'status_changed' and since.occurred_at >= ${thisWeek})`

  const result = await q.execute(sql`
    with closed as (
      select ev.object_id from ${statusChanges(workspaceId, inWeek, changedThisWeek)} ev
      where ${scoped(events, workspaceId, 'ev')}
        and ev.period and ev.is_last and ev.payload ->> 'to' = 'done'
    )
    select
      m.project_id as "projectId",
      (
        select count(*) from tasks done_t
        where done_t.project_id = ${project}
          and done_t.deleted_at is null
          and done_t.status = 'done'
          -- Finished this week as the review counts it, or made already done.
          and (done_t.id in (select object_id from closed)
            or (done_t.completed_at >= ${thisWeek} and done_t.completed_at = done_t.created_at))
          and ${isLeafSql('done_t')}
      ) as "doneThisWeek",
      ${openTaskCountSql(project)} as remaining,
      leaves.in_progress as "inProgress",
      leaves.done,
      leaves.counted,
      (
        select count(*) from tasks late_t
        where late_t.project_id = ${project}
          and late_t.deleted_at is null
          and ${lateSql('late_t', todayStarts)}
      ) as overdue,
      last_activity.day as "lastActivityOn",
      ${today} - last_activity.day as "quietDays",
      (((
        select min(next_t.due_at) from tasks next_t
        where next_t.project_id = ${project}
          and next_t.deleted_at is null
          and ${taskOpenSql('next_t')}
          and next_t.due_at >= ${todayStarts}
      ) at time zone ${timezone})::date) as "nextDueOn"
    from unnest(array[${sql.join(
      projects.map((p) => sql`${p.id}`),
      sql`, `,
    )}]::uuid[]) as m(project_id)
    -- The day of the project's last logged change, read once for both columns that use it.
    cross join lateral (
      select (max(ev.occurred_at) at time zone ${timezone})::date as day
      from events ev
      join tasks ev_t on ev_t.id = ev.object_id and ev.object_type = 'task'
      where ev_t.project_id = ${project}
    ) last_activity
    cross join lateral (
      select
        count(*) filter (where leaf_t.status = 'in_progress') as in_progress,
        count(*) filter (where leaf_t.status = 'done') as done,
        count(*) filter (where leaf_t.status not in ('backlog', 'cancelled')) as counted
      from tasks leaf_t
      where leaf_t.project_id = ${project} and leaf_t.deleted_at is null and ${isLeafSql('leaf_t')}
    ) leaves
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
