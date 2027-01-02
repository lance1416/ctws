import { FINISHED_TASK_STATUSES, type TaskId, type UserId, type WorkspaceId } from '@ctws/contracts'
import { eq, sql, type SQL } from 'drizzle-orm'
import type { Queryable, Tx } from '../../../platform/db/client'
import { liveUnder, type Scope, within } from '../../../platform/db/scope'
import { ident, sqlValues } from '../../../platform/db/sql'
import { inLiveProject, projectScope } from '../../../shell/projects'
import { tasks, type Task } from '../tables'
import { isLeafSql } from './rows'
import { NotFound } from '../../../platform/errors'

/** How a raw query names the task table and the project table joined to it: `t` and `p`. */
type Aliases = { task: string; project: string }

/**
 * A live task in a project this workspace can see, for raw SQL that joins the task's project; a
 * task has no workspace of its own, so the project decides.
 */
export const visibleTasks = (workspaceId: WorkspaceId, as: Aliases): Scope =>
  liveUnder(as.task, projectScope(workspaceId, as.project))

/** `visibleTasks`, for a query builder over `tasks` alone. */
const visibleTask = (workspaceId: WorkspaceId): Scope =>
  liveUnder('tasks', inLiveProject(workspaceId, sql`${ident('tasks')}.project_id`))

const FINISHED = sqlValues(FINISHED_TASK_STATUSES)

/** The task under the alias is done or cancelled. */
export const taskFinishedSql = (task: string): SQL => sql`${ident(task)}.status in (${FINISHED})`

/** The task under the alias is still open. */
export const taskOpenSql = (task: string): SQL => sql`${ident(task)}.status not in (${FINISHED})`

/** Whose tasks are asked for: one member's, nobody's, or everybody's. */
export type OfPerson = UserId | 'none' | undefined

export const isOfPerson = (task: Pick<Task, 'assigneeId'>, person: OfPerson): boolean =>
  person === undefined || task.assigneeId === (person === 'none' ? null : person)

/** `isOfPerson`, of the task under the alias. */
export const ofPersonSql = (task: string, person: OfPerson): SQL => {
  if (person === undefined) return sql`true`
  const assignee = sql`${ident(task)}.assignee_id`
  return person === 'none' ? sql`${assignee} is null` : sql`${assignee} = ${person}`
}

/**
 * The task under the alias is late: open, and its deadline before the day that starts at
 * `dayStarts`. One meaning everywhere a missed deadline is counted or coloured; planning it for a
 * day does not unmiss it.
 */
export const lateSql = (task: string, dayStarts: SQL) =>
  sql`(
    ${taskOpenSql(task)}
    and ${ident(task)}.due_at is not null
    and ${ident(task)}.due_at < ${dayStarts}
  )`

/**
 * How many live open leaves the project `projectId` names has: a parent organises the work under
 * it, and is not one more thing open. The project list correlates it through the literal
 * `projects.id`: a drizzle column would render unqualified.
 */
export const openTaskCountSql = (projectId: SQL = sql`projects.id`) =>
  sql<number>`(
    select count(*) from tasks open_t
    where open_t.project_id = ${projectId}
      and open_t.deleted_at is null
      and ${taskOpenSql('open_t')}
      and ${isLeafSql('open_t')}
  )`.mapWith(Number)

/** How many live tasks of the project have one under them: Move to… offers those. */
export const parentTaskCountSql = (projectId: SQL = sql`projects.id`) =>
  sql<number>`(
    select count(*) from tasks parent_t
    where parent_t.project_id = ${projectId}
      and parent_t.deleted_at is null
      and not ${isLeafSql('parent_t')}
  )`.mapWith(Number)

const byId = (q: Queryable, workspaceId: WorkspaceId, id: TaskId) =>
  q
    .select()
    .from(tasks)
    .where(within(visibleTask(workspaceId), eq(tasks.id, id)))
    .$dynamic()

/** One visible task. Missing, deleted and foreign ids all read as not found. */
export async function getTask(q: Queryable, workspaceId: WorkspaceId, id: TaskId): Promise<Task> {
  const [row] = await byId(q, workspaceId, id)
  if (!row) throw new NotFound('Task')
  return row
}

/** `getTask`, with the row locked for the rest of the transaction. */
export async function lockTask(q: Tx, workspaceId: WorkspaceId, id: TaskId): Promise<Task> {
  const [row] = await byId(q, workspaceId, id).for('update')
  if (!row) throw new NotFound('Task')
  return row
}
