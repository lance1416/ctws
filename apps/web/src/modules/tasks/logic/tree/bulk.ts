import type { TaskId, TaskResponse, TaskStatus } from '@ctws/contracts'
import { derivedStatus } from '@ctws/core'

type Node = Pick<TaskResponse, 'id' | 'parentId' | 'status'>

/**
 * What Done on the picked rows does. A task with subtasks takes its status from them, so none is
 * marked: with nothing left open under it once the others are done it is finished too (`follow`),
 * else it is `held`.
 */
export function finishPlan(tasks: readonly Node[], picked: readonly TaskId[]) {
  const children = new Map<TaskId, Node[]>()
  for (const t of tasks) {
    if (t.parentId === null) continue
    const list = children.get(t.parentId)
    if (list) list.push(t)
    else children.set(t.parentId, [t])
  }
  const mark = picked.filter((id) => !children.has(id))
  const marked = new Set(mark)
  const after = (t: Node): TaskStatus =>
    derivedStatus((children.get(t.id) ?? []).map(after)) ?? (marked.has(t.id) ? 'done' : t.status)
  const parents = tasks.filter((t) => children.has(t.id))
  const finished = new Set(parents.filter((t) => after(t) === 'done').map((t) => t.id))
  return {
    mark,
    follow: picked.filter((id) => finished.has(id)),
    held: picked.filter((id) => children.has(id) && !finished.has(id)),
  }
}
