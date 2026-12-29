import { type TaskResponse, type ProjectId, type TaskId } from '@ctws/contracts'
import { useMemo, useState } from 'react'
import { isFinished } from '../../logic/status'
import { loadShownDone, saveShownDone } from '../../logic/tree/collapse'

/** Where a finished row is folded away: under its parent, or at the project's own top level. */
export type DoneGroup = TaskId | 'top'
const groupOf = (t: Pick<TaskResponse, 'parentId'>): DoneGroup => t.parentId ?? 'top'

type Closed = {
  all: number
  allCancelled: number
  hidden: number
  cancelled: number
  held: number
}

type Shown = {
  visible: readonly TaskResponse[]
  /**
   * Per group, its closed rows and how many are folded away, of each how many were cancelled, and
   * how many were finished here.
   */
  closed: Map<DoneGroup, Closed>
  /** The rows no group folds away: unfinished, or with something unfinished below. */
  live: ReadonlySet<string>
  /** The rows finished right here, and every row above one. */
  held: ReadonlySet<string>
}

/** The tasks a tree shows, and what each group folds away: see `useTreeVisibility`. */
function visibleTasks(
  tasks: readonly TaskResponse[],
  open: ReadonlySet<DoneGroup>,
  kept: ReadonlySet<string>,
): Shown {
  const index = new Map(tasks.map((t) => [t.id, t]))
  const live = new Set<string>()
  for (const t of tasks) {
    if (isFinished(t.status)) continue
    // Walk up marking ancestors: an unfinished task keeps every parent above it on screen.
    // `live.has` stops the walk, so each chain is climbed once and the whole pass is O(n).
    for (let at = t as TaskResponse | undefined; at && !live.has(at.id);) {
      live.add(at.id)
      at = at.parentId === null ? undefined : index.get(at.parentId)
    }
  }
  // The rows finished right here, and the parents above them, which one may have finished too.
  const held = new Set<string>()
  for (const id of kept)
    for (let at = index.get(id as TaskId); at && !held.has(at.id);) {
      held.add(at.id)
      at = at.parentId === null ? undefined : index.get(at.parentId)
    }
  // A closed row shows when its group is open and its parent shows, or when it is held. Memoised,
  // and a cycle the server should never send reads as hidden.
  const seen = new Map<string, boolean>()
  const shows = (t: TaskResponse): boolean => {
    const known = seen.get(t.id)
    if (known !== undefined) return known
    seen.set(t.id, false)
    const parent = t.parentId === null ? undefined : index.get(t.parentId)
    const result =
      live.has(t.id) ||
      held.has(t.id) ||
      (open.has(groupOf(t)) && (parent === undefined || shows(parent)))
    seen.set(t.id, result)
    return result
  }
  const visible = tasks.filter(shows)
  const closed: Shown['closed'] = new Map()
  for (const t of tasks) {
    if (live.has(t.id)) continue
    const parent = t.parentId === null ? undefined : index.get(t.parentId)
    // Only where it would show: under a parent that is itself on screen.
    if (parent && !shows(parent)) continue
    const group = groupOf(t)
    const counts = closed.get(group) ?? {
      all: 0,
      allCancelled: 0,
      hidden: 0,
      cancelled: 0,
      held: 0,
    }
    counts.all++
    if (t.status === 'cancelled') counts.allCancelled++
    if (!shows(t)) {
      counts.hidden++
      if (t.status === 'cancelled') counts.cancelled++
    }
    if (held.has(t.id)) counts.held++
    closed.set(group, counts)
  }
  return { visible, closed, live, held }
}

/** What a group folds away: "2 done, 1 cancelled". */
export function foldedWords({ hidden, cancelled }: { hidden: number; cancelled: number }): string {
  const done = hidden - cancelled
  return [done > 0 && `${done} done`, cancelled > 0 && `${cancelled} cancelled`]
    .filter(Boolean)
    .join(', ')
}

/** What folds an open group away again: its rows are done, unless every one was cancelled. */
export const hideWords = ({ all, allCancelled }: { all: number; allCancelled: number }) =>
  all === allCancelled ? 'Hide cancelled' : 'Hide done'

/**
 * A finished row folds away under its parent, which says "12 done" and opens them on a press,
 * remembered per project; the project's own finished rows fold the same way at the end. A finished
 * parent with unfinished children stays, and so does a row finished right here, under its parent,
 * for this mount, greyed where it was so a second `x` can undo it. A group holding such a row reads
 * as open: its "Hide done" folds every closed row in it away, the ones just finished too, and
 * leaves the parent it is under where it is.
 */
export function useTreeVisibility(projectId: ProjectId, all: readonly TaskResponse[]) {
  const [open, setOpen] = useState<ReadonlySet<DoneGroup>>(() => loadShownDone(projectId))
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set())

  const shown = useMemo(() => visibleTasks(all, open, kept), [all, open, kept])
  const isOpen = (group: DoneGroup) => open.has(group) || (shown.closed.get(group)?.held ?? 0) > 0
  /** `kept` once `group` folds: without its closed rows and what is below them. */
  const keptWithout = (group: DoneGroup) => {
    const index = new Map(all.map((t) => [t.id as string, t]))
    const next = new Set(
      [...kept].filter((id) => {
        for (let at = index.get(id); at; at = index.get(at.parentId ?? ''))
          if (groupOf(at) === group && !shown.live.has(at.id)) return false
        return true
      }),
    )
    // The parent it is under may have been here for those rows alone: it goes with its own group.
    if (group !== 'top' && shown.held.has(group)) next.add(group)
    return next
  }

  const save = (next: ReadonlySet<DoneGroup>) => {
    setOpen(next)
    saveShownDone(projectId, next)
  }
  return {
    visible: shown.visible,
    /** What `visible` would be for these tasks: for a list newer than the last render. */
    visibleOf: (tasks: readonly TaskResponse[]) => visibleTasks(tasks, open, kept).visible,
    closed: shown.closed,
    isOpen,
    toggle: (group: DoneGroup) => {
      const next = new Set(open)
      if (isOpen(group)) {
        // Hide done: the group shut, and what was kept in it goes with the rest.
        next.delete(group)
        setKept(keptWithout(group))
      } else next.add(group)
      save(next)
    },
    /** Opens the groups that fold this task or a finished row above it away, so it shows. */
    reveal: (id: TaskId) => {
      const index = new Map(all.map((t) => [t.id, t]))
      const next = new Set(open)
      for (
        let at = index.get(id);
        at;
        at = at.parentId === null ? undefined : index.get(at.parentId)
      )
        if (isFinished(at.status)) next.add(groupOf(at))
      save(next)
    },
    /** Keeps these just-finished rows on screen. */
    keep: (ids: Iterable<string>) => setKept((prev) => new Set([...prev, ...ids])),
  }
}
