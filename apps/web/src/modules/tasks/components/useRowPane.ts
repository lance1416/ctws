import { idFrom, taskId, type TaskId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Steps } from '../../../platform/ui/PanelHead'
import { isGone } from '../../../platform/http/gone'
import { isFocusFree } from '../../../platform/ui/focusFree'
import { stillThereQuery, taskQuery } from '../api'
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
 * A list of tasks and the pane one of them is open in. The pane's task is looked up in the list on
 * each render, so one that has left it (deleted, moved, finished off the page) closes its pane;
 * nobody took that step, so the open id is put right in place. Closed, focus goes back to the row
 * it was opened from; when the pane takes its task away, to a neighbouring row. A task deleted
 * elsewhere while its notes have words not yet saved stays open as it was, and they with it.
 */
export function useRowPane<T extends { id: TaskId }>({
  rows,
  tasks,
  settled,
  openId,
  setOpenId,
  heading,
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
}) {
  const focus = useFocusAfterRemoval({ rows, heading, open: openId })
  const found = tasks.find((t) => t.id === openId)
  const last = useRef(found)
  if (found) last.current = found
  const id = openId ?? idFrom(taskId, '')
  const isUnsaved = useHasUnsavedNotes(id)
  const isMissing = settled && !found && isUnsaved && last.current?.id === openId
  const there = useQuery({ ...stillThereQuery(id), enabled: isMissing })
  const openTask = found ?? (isMissing && !there.isSuccess ? last.current : undefined)
  useEffect(() => {
    if (openId && settled && !openTask) setOpenId(null, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setOpenId may be new each render; this reacts to the data.
  }, [openId, openTask, settled])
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
