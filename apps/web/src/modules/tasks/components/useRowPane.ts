import { idFrom, taskId, type TaskId, type TaskResponse } from '@ctws/contracts'
import { useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Steps } from '../../../platform/ui/PanelHead'
import { isGone } from '../../../platform/http/gone'
import { isFocusFree } from '../../../platform/ui/focusFree'
import { useUndo } from '../../../platform/ui/undo'
import { useMe } from '../../../shell/auth'
import { focusPageName } from '../../../shell/layout'
import { type ProjectTasks, stillThereQuery, taskKeys, taskQuery } from '../api'
import { deletedByOther } from '../logic/groupWords'
import { IN_A_PROJECT, isTakenHere, type Written } from '../logic/ownWrites'
import { useHasUnsavedNotes } from './useTaskNotes'

/**
 * The rows a list draws, by id: each row's focus carrier registers through `ref(id)`, so the list
 * focuses a row without searching the page for an attribute that a rename would quietly break.
 * One task can be drawn twice (in progress and due today); its first in reading order counts.
 */
export function useRowRefs() {
  const drawn = useRef(new Map<TaskId, Set<HTMLElement>>())
  const refs = useRef(new Map<TaskId, (el: HTMLElement | null) => () => void>())
  const inOrder = () =>
    [...drawn.current]
      .flatMap(([id, els]) => [...els].map((el) => ({ id, el })))
      .sort((a, b) =>
        a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      )
  const get = (id: TaskId) => inOrder().find((row) => row.id === id)?.el ?? null
  return {
    /** The ref of `id`'s focus carrier; the same function every render. */
    ref: (id: TaskId) => {
      let ref = refs.current.get(id)
      if (!ref) {
        ref = (el) => {
          if (el) drawn.current.set(id, (drawn.current.get(id) ?? new Set()).add(el))
          return () => {
            if (el) drawn.current.get(id)?.delete(el)
            if (drawn.current.get(id)?.size === 0) drawn.current.delete(id)
          }
        }
        refs.current.set(id, ref)
      }
      return ref
    },
    get,
    /** The drawn rows' ids in reading order. */
    ids: () => inOrder().map((row) => row.id),
    first: () => inOrder()[0]?.el ?? null,
    /** The row the focus is on. */
    focused: () => inOrder().find((row) => row.el.contains(document.activeElement))?.id ?? null,
  }
}

export type RowRefs = ReturnType<typeof useRowRefs>

/**
 * When a row leaves a list, focus goes to the nearest row before it, where the eye already was,
 * else after it, else the heading. `expect(id)` before a change that may remove the row, `drop(id)`
 * once it settled with the row still there; the open pane's row is expected until the pane closes.
 * `forget(id)` when the change itself says where the focus goes.
 */
function useFocusAfterRemoval({
  rows,
  heading,
  open,
}: {
  rows: RowRefs
  heading: () => HTMLElement | null
  /** The row whose pane is open, if any. */
  open: TaskId | null
}) {
  const plans = useRef(new Map<TaskId, { order: readonly TaskId[] }>())

  useEffect(() => {
    for (const [self, plan] of plans.current) {
      // While its pane is open, focus is the pane's: the row may be hidden behind it (a task
      // finished from the pane) and the person is still reading.
      if (rows.get(self) || self === open) {
        if (rows.get(self)) plan.order = rows.ids()
        continue
      }
      plans.current.delete(self)
      const at = plan.order.indexOf(self)
      const near = [...plan.order.slice(0, Math.max(at, 0)).reverse(), ...plan.order.slice(at + 1)]
      const target = near.map(rows.get).find((el) => el !== null) ?? heading()
      // Not from what the person has gone on to by then: a finished row leaves seconds later.
      if (isFocusFree(null)) target?.focus()
    }
  })

  const expect = (id: TaskId) => {
    plans.current.set(id, { order: rows.ids() })
  }
  // A tick later, so a list refetched by the change has rendered (and moved focus) first; and
  // only this plan, not one a newer `expect` has made since.
  const drop = (id: TaskId) => {
    const plan = plans.current.get(id)
    setTimeout(() => {
      if (plans.current.get(id) === plan) plans.current.delete(id)
    }, 0)
  }

  const forget = (id: TaskId) => {
    plans.current.delete(id)
  }

  useEffect(() => {
    if (!open) return
    expect(open)
    return () => drop(open)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- expect and drop only touch the ref; this is about the pane opening.
  }, [open])

  return { expect, drop, forget }
}

/**
 * Whether an open task was found to be deleted elsewhere, by whichever read of it says so. Once it
 * was, it stays so: asked again, a read forgets its answer until the next.
 */
export function useIsDeleted(id: TaskId): boolean {
  const there = useQuery({ ...stillThereQuery(id), enabled: false })
  const one = useQuery({ ...taskQuery(id), enabled: false })
  const [isDeleted, setIsDeleted] = useState(false)
  if (!isDeleted && (isGone(there.error) || isGone(one.error))) setIsDeleted(true)
  return isDeleted
}

/** To the rows drawn before and after the open one, the ones its list shows now. */
function useSteps(
  rows: RowRefs,
  open: TaskId | null,
  setOpenId: (id: TaskId, options: { replace: true }) => void,
): Steps | null {
  const [order, setOrder] = useState<readonly TaskId[]>([])
  // Known only once they are drawn, and changed by any draw; set only when it has changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the rows are read from the page, which no value says has changed.
  useLayoutEffect(() => {
    if (!open) return
    const now = [...new Set(rows.ids())]
    if (now.length !== order.length || now.some((id, i) => id !== order[i])) setOrder(now)
  })
  const at = open ? order.indexOf(open) : -1
  if (at < 0) return null
  const to = (id: TaskId | undefined) => (id ? () => setOpenId(id, { replace: true }) : null)
  return { previous: to(order[at - 1]), next: to(order[at + 1]) }
}

/**
 * The open task of somebody in a team, once it has left its list and not by this page: another
 * member moved, finished or deleted it while it was being read. It stays, as its own read has it,
 * until the person closes it or that read finds it deleted. `narrowedBy` is what the person has the
 * list show: with another one than it was last seen by, they took it off themselves.
 */
function useLeftByOther(
  id: TaskId,
  isMissing: boolean,
  { leavesBy, narrowedBy }: { leavesBy: readonly Written[]; narrowedBy: string },
) {
  const qc = useQueryClient()
  const isInATeam = (useMe().data?.teams?.length ?? 0) > 0
  // Decided once, as it leaves: what the person writes in it after that does not close it.
  const [left, setLeft] = useState<{ id: TaskId; isKept: boolean } | null>(null)
  let now = isMissing ? left : null
  const seen = useRef({ narrowedBy, trees: [] as TaskResponse[][] })
  if (!isMissing) {
    const lists = qc.getQueriesData<Pick<ProjectTasks, 'tasks'>>({ queryKey: taskKeys.lists })
    const having = lists.flatMap(([, list]) =>
      list?.tasks.some((t) => t.id === id) ? [list.tasks] : [],
    )
    seen.current = { narrowedBy, trees: having.length > 0 ? having : seen.current.trees }
  }
  if (isMissing && now?.id !== id)
    now = {
      id,
      isKept:
        isInATeam &&
        seen.current.narrowedBy === narrowedBy &&
        !isTakenHere(id, leavesBy, seen.current.trees, qc.isMutating() > 0),
    }
  if (now !== left) setLeft(now)
  const isKept = now?.isKept === true
  const own = useQuery({ ...taskQuery(id), enabled: isKept, staleTime: 0 })
  // Deleted from its own pane: no list is left whose row would go and close it.
  const isDeletedHere =
    useMutationState({
      filters: {
        status: 'success',
        predicate: (m) => m.meta?.gone?.some((key) => key.includes(id)) === true,
      },
    }).length > 0
  return {
    isKept: isKept && !isDeletedHere,
    task: isKept && !own.isFetching ? own.data : undefined,
    isDeleted: isKept && isGone(own.error),
  }
}

/**
 * A list of tasks and the pane one of them is open in. The pane's task is looked up in the list on
 * each render, so one that the person took off it (deleted, moved, finished off the page) closes
 * its pane; nobody took that step, so the open id is put right in place. Closed, focus goes back to
 * the row it was opened from; when the pane takes its task away, to a neighbouring row. What
 * another member does to it leaves it open, unless they delete it: the foot says so then, and the
 * focus goes to no other task. Deleted elsewhere while its notes have words not yet saved, it stays
 * open as it was, and they with it.
 */
export function useRowPane<T extends { id: TaskId }>({
  rows,
  tasks,
  settled,
  openId,
  setOpenId,
  heading,
  leavesBy = IN_A_PROJECT,
  narrowedBy = '',
  elsewhere,
}: {
  /** The list's rows, from `useRowRefs`. */
  rows: RowRefs
  tasks: readonly T[]
  /** The list has loaded, so a task missing from it is gone rather than not read yet. */
  settled: boolean
  openId: TaskId | null
  setOpenId: (id: TaskId | null, options?: { replace?: boolean }) => void
  /** Where focus goes when no row is left. */
  heading: () => HTMLElement | null
  /** What of a task can take it off this list, as the person writes it. */
  leavesBy?: readonly Written[]
  /** The person's own search and filters, as one text. */
  narrowedBy?: string
  /** For one of several lists on a page, whether another has the open task, to leave it to that. */
  elsewhere?: { isElsewhere: boolean; leave: () => void }
}) {
  const focus = useFocusAfterRemoval({ rows, heading, open: openId })
  const found = tasks.find((t) => t.id === openId)
  const last = useRef<T | TaskResponse | undefined>(found)
  if (found) last.current = found
  const id = openId ?? idFrom(taskId, '')
  const isUnsaved = useHasUnsavedNotes(id)
  const isMissing = settled && !found && openId !== null && last.current?.id === openId
  const other = useLeftByOther(id, isMissing, { leavesBy, narrowedBy })
  if (other.task) last.current = other.task
  const isLost = isMissing && isUnsaved && !other.isKept
  const there = useQuery({ ...stillThereQuery(id), enabled: isLost })
  const stays = other.isKept ? !other.isDeleted || isUnsaved : isLost && !there.isSuccess
  const isGivenUp = other.isKept && elsewhere?.isElsewhere === true
  const openTask = found ?? (isMissing && stays && !isGivenUp ? last.current : undefined)
  const say = useUndo()
  const wasDeleted = other.isKept && other.isDeleted ? last.current : undefined
  useEffect(() => {
    if (!openId || !settled || openTask) return
    if (isGivenUp) return elsewhere?.leave()
    setOpenId(null, { replace: true })
    if (!wasDeleted || !('title' in wasDeleted)) return
    say.news(deletedByOther(wasDeleted.title))
    focus.forget(openId)
    // Once the pane is gone. Not to a row: the next key would be for another task.
    setTimeout(() => {
      if (isFocusFree(null)) focusPageName()
    }, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setOpenId may be new each render; this reacts to the data.
  }, [openId, openTask, settled, isGivenUp])
  return {
    focus,
    openTask,
    steps: useSteps(rows, openTask ? openId : null, setOpenId),
    /** Back to the row it was opened from, once the pane is gone; else the first, else the heading. */
    close: () => {
      const id = openId
      setOpenId(null)
      if (id) queueMicrotask(() => (rows.get(id) ?? rows.first() ?? heading())?.focus())
    },
  }
}
