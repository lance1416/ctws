import { type DependencyRef, type ProjectId, type TaskId, type WorkspaceId } from '@ctws/contracts'
import type { Rollup } from '@ctws/core'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Db, Queryable } from '../../../platform/db/client'
import { getProject } from '../../../shell/projects'
import { tasks, type Task } from '../tables'
import { blockersFor } from './dependencies'
import { projectRollups } from './rollup'
import { isOfPerson, type OfPerson } from './scope'

/** Every live task of a project in sibling order, flat; the client builds the tree. */
export async function listProjectTasks(
  q: Queryable,
  workspaceId: WorkspaceId,
  projectId: ProjectId,
): Promise<Task[]> {
  await getProject(q, workspaceId, projectId)
  return q
    .select()
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.deletedAt)))
    .orderBy(asc(tasks.rank), asc(tasks.id))
}

/**
 * The project page's three reads share one snapshot, or a task finished between them would show
 * open beside a rollup that already counts it. Read committed takes a snapshot per statement.
 */
export const BOARD_TX = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const

type ProjectBoard = {
  tasks: Task[]
  rollups: Map<TaskId, Rollup>
  blockers: Map<TaskId, DependencyRef[]>
}

/** The tasks that are asked for and every one above them, in the order they are in. */
function withAncestors(all: readonly Task[], isAsked: (task: Task) => boolean): Task[] {
  const byId = new Map(all.map((t) => [t.id, t]))
  const kept = new Set<TaskId>()
  for (const task of all) {
    for (let t = isAsked(task) ? task : undefined; t && !kept.has(t.id);) {
      kept.add(t.id)
      t = t.parentId ? byId.get(t.parentId) : undefined
    }
  }
  return all.filter((t) => kept.has(t.id))
}

/** With `person`, the tasks of his and what is above them. */
export async function projectBoard(
  db: Db,
  workspaceId: WorkspaceId,
  projectId: ProjectId,
  timezone: string,
  now: Date,
  person: OfPerson,
): Promise<ProjectBoard> {
  return db.transaction(async (tx) => {
    const all = await listProjectTasks(tx, workspaceId, projectId)
    const tasks = person === undefined ? all : withAncestors(all, (t) => isOfPerson(t, person))
    const shown = new Set(tasks.map((t) => t.id))
    const every = await projectRollups(tx, workspaceId, projectId, timezone, now)
    const rollups = new Map([...every].filter(([id]) => shown.has(id)))
    const blockers = await blockersFor(
      tx,
      workspaceId,
      tasks.map((t) => t.id),
    )
    return { tasks, rollups, blockers }
  }, BOARD_TX)
}
