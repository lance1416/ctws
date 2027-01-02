import { taskId } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { columnShape, columnsOf } from '../../../platform/db/raw'
import { ident } from '../../../platform/db/sql'
import { tasks } from '../tables'

/** Every task column under the alias `t`, each named by its field. */
export const TASK_COLUMNS = columnsOf(tasks, 't')

/** A task read by raw SQL, with its project and parent named as `projectName` and `parentTitle`. */
export const taskRow = z.object({
  ...columnShape(tasks),
  projectName: z.string(),
  parentTitle: z.string().nullable(),
})

/** The task under the alias has no live children: a leaf, whose status is its own. */
export const isLeafSql = (task: string): SQL =>
  sql`not exists (
    select 1 from tasks child
    where child.parent_id = ${ident(task)}.id and child.deleted_at is null
  )`

/**
 * A parent's leaves as JSON: done, counted (neither in the backlog nor cancelled) and in the
 * backlog, the one measure its square and its "1/4" share.
 */
export const childCountsSql = (task: string): SQL =>
  sql`(
    with recursive under as (
      select c.id, c.status from tasks c
      where c.parent_id = ${ident(task)}.id and c.deleted_at is null
      union all
      select g.id, g.status from tasks g join under on g.parent_id = under.id
      where g.deleted_at is null
    )
    select json_build_object(
      'done', count(*) filter (where under.status = 'done'),
      'counted', count(*) filter (where under.status not in ('backlog', 'cancelled')),
      'backlog', count(*) filter (where under.status = 'backlog')
    )
    from under
    where not exists (
      select 1 from tasks k where k.parent_id = under.id and k.deleted_at is null
    )
  )`

/**
 * The task's ancestors as a JSON array, root first, parent last; `[]` directly under the project.
 * A chain is at most MAX_TASK_DEPTH long, so the walk per row is bounded.
 */
export const pathSql = (task: string): SQL =>
  sql`(
    with recursive up(id, parent_id, title, depth) as (
      select a.id, a.parent_id, a.title, 1 from tasks a where a.id = ${ident(task)}.parent_id
      union all
      select a.id, a.parent_id, a.title, up.depth + 1 from tasks a join up on a.id = up.parent_id
    )
    select coalesce(
      json_agg(json_build_object('id', id, 'title', title) order by depth desc),
      '[]'::json
    ) from up
  )`

/** `taskRow` with its path. */
export const pathRow = taskRow.extend({
  path: z.array(z.object({ id: taskId, title: z.string() })),
})
