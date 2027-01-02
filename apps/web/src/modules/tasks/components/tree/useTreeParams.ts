import { idFrom, taskId, type TaskResponse, type TaskId } from '@ctws/contracts'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useIsShown } from '../../../../platform/ui/InOrder'
import { INSPECT, useInspectFromLink } from '../../../../shell/inspector'
import { useForgetRecent } from '../../../../shell/search'
import { isFinished } from '../../logic/status'
import { ancestorsOf } from '../../logic/tree/ancestors'
import type { RowRefs } from '../useRowPane'

/**
 * `?task=<id>` is the open task. `?reveal=<id>` unfolds the task's ancestors, shows it if hidden
 * and focuses it, then is dropped so a later fold is not fought on every render.
 */
export function useTreeParams({
  rows,
  tasks,
  unfold,
  showFinished,
  onRevealed,
}: {
  /** The tree's rows, which the revealed one is focused among. */
  rows: Pick<RowRefs, 'get'>
  tasks: readonly TaskResponse[] | undefined
  unfold: (ids: readonly TaskId[]) => void
  /** Opens what folds this finished task, or a finished row above it, away. */
  showFinished: (id: TaskId) => void
  onRevealed: (id: TaskId) => void
}) {
  const [params, setParams] = useSearchParams()
  const { openId, setOpenId } = useTaskParam()
  const revealParam = params.get('reveal')
  const reveal = revealParam === null ? null : idFrom(taskId, revealParam)

  const forget = useForgetRecent()
  const pending = useRef<TaskId | null>(null)
  useEffect(() => {
    if (!reveal || !tasks) return
    // Not in this project: a dead link, not a focus target to invent.
    const target = tasks.find((t) => t.id === reveal)
    if (!target) {
      forget('task', reveal)
      return
    }
    if (isFinished(target.status)) showFinished(reveal)
    unfold(ancestorsOf(tasks, reveal))
    pending.current = reveal
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('reveal')
        return next
      },
      { replace: true },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- not the handlers, new each render: this is about the parameter and data.
  }, [reveal, tasks, setParams, forget])

  const isShown = useIsShown()
  // The row exists only once the unfold has rendered, so focus waits for that render.
  useEffect(() => {
    const id = pending.current
    if (!id || !isShown) return
    const el = rows.get(id)
    if (!el) return
    pending.current = null
    onRevealed(id)
    el.focus()
    el.scrollIntoView({ block: 'center' })
  })

  return { openId, setOpenId }
}

const LINK_PARAMS = ['task', 'reveal'] as const

/**
 * A phone has no pane beside the tree: the task a link names, as either, opens in the sheet. It
 * may be done or folded away, so the row is not waited for.
 */
export function useLinkedTaskInSheet() {
  const [params] = useSearchParams()
  const id = params.get('task') ?? params.get('reveal')
  useInspectFromLink(id ? { type: 'task', id } : null, LINK_PARAMS)
}

/** Something opened from the page takes the open task's place. */
export const leaveTask = (address: URLSearchParams) => address.delete('task')

/** Whether a task is open now, though the page may not be drawn again since the last press. */
export const isTaskInAddress = () => new URLSearchParams(window.location.search).has('task')

/**
 * The open task, `?task=<id>`, on a project page: the tree's and the board's alike. Opened or closed
 * from the page it is the one panel there, so the inspector goes; put right in place, `replace`, as
 * its task has left the list, what was opened from it stays.
 */
export function useTaskParam() {
  const [params, setParams] = useSearchParams()
  const setOpenId = (id: TaskId | null, { replace = false }: { replace?: boolean } = {}) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (id) next.set('task', id)
        else next.delete('task')
        if (id || !replace) next.delete(INSPECT)
        return next
      },
      { replace },
    )
  const task = params.get('task')
  return { openId: task === null ? null : idFrom(taskId, task), setOpenId }
}

/** The lists on the page that have a task that is open, the one that had it first before the rest. */
const holders = new Map<TaskId, readonly object[]>()
const heard = new Set<() => void>()
const hear = (run: () => void) => {
  heard.add(run)
  return () => void heard.delete(run)
}
const hold = (id: TaskId, change: (was: readonly object[]) => readonly object[]) => {
  const now = change(holders.get(id) ?? [])
  if (now.length > 0) holders.set(id, now)
  else holders.delete(id)
  for (const run of heard) run()
}

/**
 * The open task of the page, for one of its lists: null in every list but that which has it, or had
 * it when it was opened, so that the others do not close it as gone. It is open in one of them only:
 * on its way from one to another both can have it, and then it stays in the first.
 */
export function useOwnTask(asked: TaskId | null, isHere: boolean) {
  const [me] = useState(() => ({}))
  const [own, setOwn] = useState<TaskId | null>(null)
  const first = useSyncExternalStore(hear, () => (asked ? holders.get(asked)?.[0] : undefined))
  useLayoutEffect(() => {
    if (!asked || !isHere) return
    hold(asked, (was) => [...was, me])
    return () => hold(asked, (was) => was.filter((m) => m !== me))
  }, [asked, isHere, me])
  const isElsewhere = first !== undefined && first !== me
  const isOpenHere = isHere && !isElsewhere
  if (asked && isOpenHere && own !== asked) setOwn(asked)
  return {
    openId: isOpenHere || (own === asked && !isHere) ? asked : null,
    /** Another list of the page has it. */
    isElsewhere,
    /** Leaves it to that one. */
    leave: () => setOwn(null),
  }
}
