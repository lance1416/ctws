import {
  type Connection,
  OPEN_BELOW_SHOWN,
  type TaskId,
  UNCOUNTED_TASK_STATUSES,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped } from '../../platform/db/scope'
import { anyOf, sqlValues } from '../../platform/db/sql'
import {
  byField,
  byWayOf,
  type ConnectionFieldSource,
  type ConnectionSource,
  named,
} from '../../shell/connections'
import { visibleTasks } from './queries'
import { isLeafSql } from './queries/rows'
import { taskOpenSql } from './queries/scope'
import { addDependency, removeDependency } from './service'
import { taskDependencies } from './tables'

const VISIBLE = { task: 't', project: 'p' }

const edgeRow = z.object({
  id: z.string(),
  field: z.enum(['project', 'parent', 'subtask', 'waiting-on', 'waited-on-by']),
})

const throughRow = z.object({
  id: z.string(),
  via: z.string(),
  title: z.string(),
  stage: z.string().nullable(),
})

/**
 * What joins a project and an organisation: a task in the project that is related to the
 * organisation, by hand or by a mention. The one at a stage, most recently, is the first.
 */
async function byTasks(
  q: Queryable,
  workspaceId: Parameters<ConnectionSource['edges']>[1],
  of: 'project' | 'organisation',
  ids: readonly string[],
) {
  const related = sql`
    select r.from_id as task, r.to_id as organisation from relations r
    where r.workspace_id = ${workspaceId} and r.from_type = 'task' and r.to_type = 'organisation'
    union
    select r.to_id, r.from_id from relations r
    where r.workspace_id = ${workspaceId} and r.to_type = 'task' and r.from_type = 'organisation'`
  const [far, own] =
    of === 'project'
      ? [sql`x.organisation`, sql`t.project_id`]
      : [sql`t.project_id`, sql`x.organisation`]
  const rows = await q.execute(sql`
    select ${far}::text as id, t.id::text as via, t.title, s.name as stage
    from (${related}) x
    join tasks t on t.id = x.task
    join projects p on p.id = t.project_id
    left join project_stages s on s.id = t.stage_id
    where ${visibleTasks(workspaceId, VISIBLE)} and ${own} = ${anyOf(ids)}
    order by (s.name is null), t.stage_since desc nulls last, t.updated_at desc, t.id`)
  return rowsOf(rows, throughRow).map((r) => ({
    type: of === 'project' ? ('organisation' as const) : ('project' as const),
    id: r.id,
    stage: r.stage,
    reason: byWayOf({ type: 'task', id: r.via, title: r.title }),
  }))
}

const waiting: ConnectionFieldSource = {
  field: 'waiting-on',
  holder: 'task',
  values: ['task'],
  one: false,
  connects: false,
  held: async (q, workspaceId, ids) =>
    rowsOf(
      await q.execute(sql`
        select d.blocked_id::text as holder, d.blocker_id::text as value from task_dependencies d
        where ${scoped(taskDependencies, workspaceId, 'd')} and d.blocked_id = ${anyOf(ids)}`),
      z.object({ holder: z.string(), value: z.string() }),
    ),
  put: (tx, { ctx }, holder, value) =>
    addDependency(tx, ctx, { blockedId: holder as TaskId, blockerId: value.id as TaskId }),
  take: async (tx, { ctx }, holder, value) => {
    await removeDependency(tx, ctx, {
      blockedId: holder as TaskId,
      blockerId: value.id as TaskId,
    })
    return {}
  },
}

/** Each of `ids` with itself and all under it. */
const belowSql = (ids: readonly string[]) => sql`below(top, id) as (
  select t.id, t.id from tasks t where t.id = ${anyOf(ids)}
  union all
  select b.top, t.id from below b join tasks t on t.parent_id = b.id
  where t.deleted_at is null
)`

/** The open tasks at the ends of each one's tree, the soonest due first. */
async function openBelow(
  registry: Parameters<ConnectionSource['rows']>[0],
  q: Queryable,
  workspaceId: Parameters<ConnectionSource['edges']>[1],
  ids: readonly string[],
) {
  const rows = rowsOf(
    await q.execute(sql`
      with recursive ${belowSql(ids)}
      select * from (
        select b.top::text as top, e.id::text as id,
          (count(*) over (partition by b.top))::int as total,
          (row_number() over (
            partition by b.top order by e.due_at nulls last, e.created_at, e.id
          ))::int as nth
        from below b join tasks e on e.id = b.id
        where e.id <> b.top and ${taskOpenSql('e')} and ${isLeafSql('e')}
      ) x where x.nth <= ${OPEN_BELOW_SHOWN} order by x.top, x.nth`),
    z.object({ top: z.string(), id: z.string(), total: z.number() }),
  )
  const tasks = new Map(
    (rows.length === 0
      ? []
      : await named(registry, q, workspaceId, 'task', [...new Set(rows.map((r) => r.id))])
    ).map((t) => [t.id as string, t]),
  )
  const byTop = new Map<string, Extract<Connection, { type: 'task' }>['openBelow']>()
  for (const r of rows) {
    const t = tasks.get(r.id)
    if (!t) continue
    const { id, title, status, dueAt } = t
    const one = byTop.get(r.top) ?? { total: r.total, items: [] }
    byTop.set(r.top, { ...one, items: [...one.items, { id, title, status, dueAt }] })
  }
  return byTop
}

export const taskConnections: ConnectionSource = {
  async edges(q, workspaceId, { type, ids }) {
    if (type === 'organisation') return byTasks(q, workspaceId, type, ids)
    if (type !== 'task' && type !== 'project') return []
    const own = anyOf(ids)
    const rows = rowsOf(
      await q.execute(
        type === 'project'
          ? sql`select t.id::text as id, 'project' as field from tasks t
              where t.project_id = ${own} and t.deleted_at is null`
          : sql`
              select t.project_id::text as id, 'project' as field from tasks t where t.id = ${own}
              union all
              select t.parent_id::text, 'parent' from tasks t
              where t.id = ${own} and t.parent_id is not null
              union all
              select t.id::text, 'subtask' from tasks t
              where t.parent_id = ${own} and t.deleted_at is null
              union all
              select d.blocker_id::text, 'waiting-on' from task_dependencies d
              where d.blocked_id = ${own}
              union all
              select d.blocked_id::text, 'waited-on-by' from task_dependencies d
              where d.blocker_id = ${own}`,
      ),
      edgeRow,
    )
    return [
      ...rows.map((r) => ({
        type: type === 'task' && r.field === 'project' ? ('project' as const) : ('task' as const),
        id: r.id,
        reason: byField(r.field),
      })),
      ...(type === 'project' ? await byTasks(q, workspaceId, type, ids) : []),
    ]
  },

  // What is still to do first, the soonest due of it or of what is open under it before the rest;
  // then the newest.
  order: async (q, workspaceId, ids) =>
    rowsOf(
      await q.execute(sql`
        with recursive ${belowSql(ids)},
        soonest(top, due) as (
          select b.top, min(e.due_at) from below b join tasks e on e.id = b.id
          where ${taskOpenSql('e')} group by b.top
        )
        select t.id::text as id from tasks t join projects p on p.id = t.project_id
        left join soonest on soonest.top = t.id
        where ${visibleTasks(workspaceId, VISIBLE)} and t.id = ${anyOf(ids)}
        order by ${taskOpenSql('t')} desc, soonest.due nulls last, t.created_at desc, t.id desc`),
      z.object({ id: z.string() }),
    ).map((r) => r.id),

  async rows(registry, q, workspaceId, ids) {
    const [things, facts, open] = await Promise.all([
      named(registry, q, workspaceId, 'task', ids),
      q.execute(sql`
        with recursive ${belowSql(ids)}
        select t.id::text as id, s.name as stage,
          exists (select 1 from tasks c where c.parent_id = t.id and c.deleted_at is null) as parent,
          (select count(*)::int from below b join tasks e on e.id = b.id
            where b.top = t.id and e.status not in (${sqlValues(UNCOUNTED_TASK_STATUSES)})
              and not exists (select 1 from tasks c where c.parent_id = e.id and c.deleted_at is null)
          ) as total,
          (select count(*)::int from below b join tasks e on e.id = b.id
            where b.top = t.id and e.status = 'done'
              and not exists (select 1 from tasks c where c.parent_id = e.id and c.deleted_at is null)
          ) as done
        from tasks t left join project_stages s on s.id = t.stage_id
        where t.id = ${anyOf(ids)}`),
      openBelow(registry, q, workspaceId, ids),
    ])
    const byId = new Map(
      rowsOf(
        facts,
        z.object({
          id: z.string(),
          stage: z.string().nullable(),
          parent: z.boolean(),
          total: z.number(),
          done: z.number(),
        }),
      ).map((f) => [f.id, f]),
    )
    return things.map((t) => {
      const f = byId.get(t.id)
      const progress = f?.parent ? { done: f.done, total: f.total } : null
      return {
        ...t,
        stage: f?.stage ?? null,
        progress,
        openBelow: open.get(t.id) ?? { total: 0, items: [] },
      }
    })
  },

  fields: [waiting],
}
