import type { TaskId, TodayTaskResponse } from '@ctws/contracts'
import { isFinished, REOPEN, type StatusMove } from '../../logic/status'
import { useState, type KeyboardEvent } from 'react'
import { focusAfterSaved, focusBlock } from '../../../../platform/ui/focusAfter'
import { useKeyTable } from '../../../../platform/keyboard/keyTable'
import { useRegistry } from '../../../../shell/registry'
import { useRowPane, useRowRefs } from '../../components/useRowPane'
import { useTaskActions } from '../../hooks/useTaskActions'
import { TASKS_ID } from '../../logic/id'
import { statusActions, TODAY_KEYS } from '../../logic/keys'
import { TODAY } from '../../logic/ownWrites'
import { remindOf, statusToDo } from '../../logic/toDo'
import { useActions } from '../../../../shell/actions'
import { useRemind } from '../../../../shell/reminders'

/** How long a row finished here stays, ticked and struck, before it leaves its list. */
const STAYS_MS = 1500
/** A row finished here, as it was drawn then, and where it stood. */
type Staying = { row: TodayTaskResponse; at: number }

/** A Today row's change of dates: both in one request, so the row never sits half moved. */
type DatesPatch = { dueAt?: string | null; scheduledOn?: string | null }

/**
 * Other modules' dated things for `day`: one hook per provider, over the registry's fixed list.
 * `failed` when any of them could not be read, and `retry` reads those again.
 */
export function useOthersToday(day: string) {
  const sources = useRegistry()
    .calendar.filter((p) => p.moduleId !== TASKS_ID)
    .map((p) => ({ moduleId: p.moduleId, ...p.useEntries({ from: day, to: day }) }))
  return {
    entries: sources.flatMap((s) => s.entries.map((e) => ({ ...e, moduleId: s.moduleId }))),
    failed: sources.some((s) => s.isError),
    retry: () => {
      for (const s of sources) if (s.isError) s.retry()
    },
  }
}

/**
 * What Today's task rows do: change a status or a date, with keys or controls, and move focus on
 * when that, or the open pane, takes a row off the page.
 */
export function useTodayRows({
  day,
  rows,
  settled,
  openId,
  setOpenId,
}: {
  /** Today, on the account's clock. */
  day: string
  rows: readonly TodayTaskResponse[]
  settled: boolean
  openId: TaskId | null
  setOpenId: (id: TaskId | null, options?: { replace?: boolean }) => void
}) {
  const keys = useKeyTable(TODAY_KEYS)
  const actions = useTaskActions({
    // Taken back while it stays: it is drawn as it was, until the list has it again.
    onShown: (id, { status }) => {
      if (status && !isFinished(status)) reopen(id, status)
    },
    // Not saved: the row is not as it is drawn here, but as the list has it.
    onFailed: (id, { status }) => {
      if (status) leave(id)
    },
    onSettled: (id, { status }) => {
      if (status && !isFinished(status)) leave(id)
    },
  })
  const remind = useRemind()
  // Focus moves on in reading order.
  const titles = useRowRefs()
  const pane = useRowPane({
    rows: titles,
    tasks: rows,
    settled,
    openId,
    setOpenId,
    heading: () => document.getElementById('today-heading'),
    leavesBy: TODAY,
  })
  const { focus } = pane
  // Rows finished here, as they were, with where they stood: the list reads again without them
  // at once, and they stay a moment longer so the change is seen and can be undone.
  const [staying, setStaying] = useState<ReadonlyMap<TaskId, Staying>>(new Map())
  /** Lets go of a row that stays; given `only`, unless it was finished again since. */
  const leave = (id: TaskId, only?: Staying) =>
    setStaying((was) => {
      if (!was.has(id) || (only && was.get(id) !== only)) return was
      const next = new Map(was)
      next.delete(id)
      return next
    })
  const stay = (row: TodayTaskResponse, status: TodayTaskResponse['status']) => {
    const staying = { row: { ...row, status }, at: rows.indexOf(row) }
    setStaying((was) => new Map(was).set(row.id, staying))
    setTimeout(() => leave(row.id, staying), STAYS_MS)
  }
  /** A new entry, so the timer that would have let the finished row go leaves it be. */
  const reopen = (id: TaskId, status: TodayTaskResponse['status']) =>
    setStaying((was) => {
      const now = was.get(id)
      return now ? new Map(was).set(id, { ...now, row: { ...now.row, status } }) : was
    })
  const setStatus = (id: TaskId, status: StatusMove) => {
    const row = rows.find((r) => r.id === id)
    const stays = row && status !== REOPEN && isFinished(status) && !isFinished(row.status)
    if (stays) stay(row, status)
    focus.expect(id)
    // A row that stays is still there when the save answers; focus moves on when it goes.
    actions.setStatus(id, status, stays ? undefined : () => focus.drop(id))
  }
  const patch = (id: TaskId, body: DatesPatch) => {
    focus.expect(id)
    actions.patch(id, body, () => focus.drop(id))
  }
  /** To another day, off the list it is on: the focus goes to the row that takes its place. */
  const replan = (id: TaskId, to: string) => {
    const next = focusAfterSaved(titles.get(id)?.closest('li') ?? null, '[data-today-row]')
    actions.patch(id, { scheduledOn: to }, next)
  }
  const planAll = (ids: readonly TaskId[], to: string) => {
    // The name of their block has the focus then: any row would look picked, though the action was
    // not on it. A tick later, once the lists read again are drawn.
    const onHead = () => setTimeout(() => focusBlock('Late', 'Planned for today'), 0)
    void actions.planAll(ids, to, day, onHead)
  }
  useActions(() => {
    const id = titles.focused()
    const t = rows.find((r) => r.id === id)
    if (!t) return null
    return {
      at: 'selected',
      title: t.title,
      actions: [
        ...(t.children ? [] : statusToDo(t.status, (next) => setStatus(t.id, next))),
        remindOf(() => remind({ type: 'task', id: t.id, title: t.title })),
      ],
    }
  })
  return {
    titles,
    pane,
    setStatus,
    patch,
    replan,
    planAll,
    /** The rows to draw: the list's, and those finished here a moment ago, where they stood. */
    shown: (list: readonly TodayTaskResponse[]): TodayTaskResponse[] => {
      const out = list.filter((r) => !staying.has(r.id))
      for (const { row, at } of [...staying.values()].sort((a, b) => a.at - b.at))
        out.splice(Math.min(Math.max(at, 0), out.length), 0, row)
      return out
    },
    // A parent's status is its children's: its row takes no status keys, only Remind me.
    onRowKeyDown: (e: KeyboardEvent, t: TodayTaskResponse) => {
      const remindMe = () => remind({ type: 'task', id: t.id, title: t.title })
      keys(
        e,
        t.children
          ? { remind: remindMe }
          : { ...statusActions(t.status, (next) => setStatus(t.id, next)), remind: remindMe },
      )
    },
  }
}
