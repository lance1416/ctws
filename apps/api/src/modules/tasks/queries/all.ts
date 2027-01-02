import {
  type ChildCounts,
  FINISHED_TASK_STATUSES,
  type ProjectId,
  type TaskId,
  type TaskStatus,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, asc, inArray, isNull } from 'drizzle-orm'
import type { Queryable } from '../../../platform/db/client'
import { unarchivedProjects } from '../../../shell/projects'
import { tasks, type Task } from '../tables'
import { isOfPerson, type OfPerson } from './scope'

type Node = Pick<Task, 'id' | 'parentId' | 'projectId' | 'status' | 'assigneeId'>

const FINISHED: readonly TaskStatus[] = FINISHED_TASK_STATUSES

export type AllTasks = {
  projects: { projectId: ProjectId; done: number; cancelled: number }[]
  tasks: Task[]
  /** Of each task of `tasks` with tasks under it, its leaves counted. */
  children: Map<TaskId, ChildCounts>
  /** Open leaves. */
  total: number
}

/**
 * Every open task of the projects not archived, with the closed ones above an open one so that
 * each tree holds together. Projects in list order, siblings in theirs. With `person`, those of his
 * and what is above them, and only his are counted but for `children`.
 */
export async function listAllTasks(
  q: Queryable,
  workspaceId: WorkspaceId,
  person: OfPerson,
): Promise<AllTasks> {
  const projectIds = (await unarchivedProjects(q, workspaceId)).map((p) => p.id)
  const live = and(inArray(tasks.projectId, projectIds), isNull(tasks.deletedAt))
  // The whole forest, five columns of it: what is kept and counted is read off it.
  const nodes: Node[] = await q
    .select({
      id: tasks.id,
      parentId: tasks.parentId,
      projectId: tasks.projectId,
      status: tasks.status,
      assigneeId: tasks.assigneeId,
    })
    .from(tasks)
    .where(live)

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const parents = new Set(nodes.flatMap((n) => n.parentId ?? []))
  const projects = new Map(
    projectIds.map((projectId) => [projectId, { projectId, done: 0, cancelled: 0 }]),
  )
  const kept = new Set<TaskId>()
  const counts = new Map<TaskId, ChildCounts>()
  let total = 0
  for (const node of nodes) {
    const open = !FINISHED.includes(node.status)
    const isAsked = isOfPerson(node, person)
    for (let n: Node | undefined = open && isAsked ? node : undefined; n && !kept.has(n.id);) {
      kept.add(n.id)
      n = n.parentId ? byId.get(n.parentId) : undefined
    }
    if (parents.has(node.id)) continue
    // One of somebody else is counted only under its parents.
    if (isAsked && open) total += 1
    else if (isAsked)
      projects.get(node.projectId)![node.status === 'done' ? 'done' : 'cancelled'] += 1
    for (let up = node.parentId; up; up = byId.get(up)?.parentId ?? null) {
      const c = counts.get(up) ?? { done: 0, counted: 0, backlog: 0 }
      if (node.status === 'done') c.done += 1
      if (node.status === 'backlog') c.backlog += 1
      else if (node.status !== 'cancelled') c.counted += 1
      counts.set(up, c)
    }
  }

  const rows =
    kept.size === 0
      ? []
      : await q
          .select()
          .from(tasks)
          .where(inArray(tasks.id, [...kept]))
          .orderBy(asc(tasks.rank), asc(tasks.id))
  const order = new Map(projectIds.map((id, i) => [id, i]))
  return {
    projects: [...projects.values()],
    tasks: rows.sort((a, b) => order.get(a.projectId)! - order.get(b.projectId)!),
    children: new Map([...counts].filter(([id]) => kept.has(id))),
    total,
  }
}
