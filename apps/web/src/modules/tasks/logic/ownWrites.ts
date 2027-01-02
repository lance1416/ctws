import type { TaskId, UpdateTaskBody } from '@ctws/contracts'
import { ancestorsOf } from './tree/ancestors'

/** How long after its answer, a write of this page may still be what took a task off a list. */
const DRAWN_MS = 2_000
/** And while a write still waits for the lists to be read again. */
const READ_MS = 30_000

/** What of a task was written: a field, its blockers, what is under it, or that it is no more. */
export type Written = keyof UpdateTaskBody | 'blockers' | 'children' | 'deleted'

/** By what a task leaves the lists of its project. */
export const IN_A_PROJECT: readonly Written[] = ['projectId', 'deleted']
/** And the lists of a day, which hold what is open, by its days, whatever its project. */
export const TODAY: readonly Written[] = [
  'status',
  'scheduledOn',
  'dueAt',
  'assigneeId',
  'children',
  'deleted',
]
/** And the lists of what a day did and left undone. */
export const A_DAY: readonly Written[] = [...TODAY, 'stageId']
/** And a list that a search and filters leave, which go by nearly everything. */
export const FOUND: readonly Written[] = [...TODAY, 'title', 'projectId', 'blockers']

/** What goes along with a task when the one it is under goes. */
const TAKES_ALONG: readonly Written[] = ['projectId', 'deleted']
/** What a task under another changes of that one: with its last one done, it is done. */
const ADDS_UP: readonly Written[] = ['status', 'projectId', 'children', 'deleted']

type Mark = { id: TaskId; what: readonly Written[]; at: number }
const marks = new Set<Mark>()

/** Marks a write, with what of the task it changes: see `isTakenHere`. */
export function takesOff<T>(id: TaskId, what: readonly Written[], write: Promise<T>): Promise<T> {
  const own: Mark = { id, what, at: 0 }
  const mark = () => {
    own.at = performance.now()
    for (const m of marks) if (own.at - m.at > READ_MS) marks.delete(m)
    marks.add(own)
  }
  mark()
  write.then(mark, mark)
  return write
}

type Tree = readonly { id: TaskId; parentId: TaskId | null }[]

/**
 * Whether `id`, which has just left a list, was taken off it by this page: by a write of what a task
 * `leavesBy` there, to itself, or to one it is under or that is under it, as the `trees` have them.
 */
export function isTakenHere(
  id: TaskId,
  leavesBy: readonly Written[],
  trees: readonly Tree[],
  isWriting: boolean,
): boolean {
  const since = performance.now() - (isWriting ? READ_MS : DRAWN_MS)
  const isUnder = (low: TaskId, high: TaskId) =>
    trees.some((tree) => ancestorsOf(tree, low).includes(high))
  return [...marks].some((m) => {
    if (m.at <= since) return false
    const has = (of: readonly Written[]) => m.what.some((w) => of.includes(w))
    if (m.id === id) return has(leavesBy)
    return (
      (has(TAKES_ALONG.filter((w) => leavesBy.includes(w))) && isUnder(id, m.id)) ||
      (leavesBy.includes('children') && has(ADDS_UP) && isUnder(m.id, id))
    )
  })
}
