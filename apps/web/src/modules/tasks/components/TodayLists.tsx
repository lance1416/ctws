import type { ReadyTaskResponse, TodayTaskResponse } from '@ctws/contracts'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useEffect, type ComponentType, type ReactNode } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { focusBlock } from '../../../platform/ui/focusAfter'
import { FlagIcon, InProgressIcon, PLACE_ICON, ToDoIcon } from '../../../platform/ui/icons'
import { StatusMark } from '../../../platform/ui/StatusMark'
import type { InspectorList } from '../../../shell/contract'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { ListHead, useCloseInspector, useInspectorGo } from '../../../shell/inspector'
import { PathAndPerson } from '../pages/today/TaskLine'
import { readyQuery, todayQuery } from '../api'
import { useTaskActions } from '../hooks/useTaskActions'
import { offeredReady, todaySegments } from '../logic/today'
import { DoneButton, DueChip } from '../pages/today/TaskLine'
import { MoveAllMenu, PlanButtons, ReadyActions } from '../pages/today/planParts'
import { ProgressSquare } from './ProgressSquare'
import { RepeatMark } from './RepeatEditor'

/** A Today block's "All N", a row at its foot. */
export const ALL_ROW =
  'flex h-9 max-lg:h-11 w-full items-center border-t border-line px-4 text-ui text-muted hover:bg-hover hover:text-ink'

/** A Today block's "All N" names its full list by these. */
export const TODAY_LISTS = {
  inProgress: 'today-in-progress',
  late: 'today-late',
  ready: 'today-ready',
} as const

type Listed = Pick<
  TodayTaskResponse | ReadyTaskResponse,
  'id' | 'title' | 'status' | 'dueAt' | 'repeat' | 'projectId' | 'projectName' | 'path' | 'assignee'
> & { children?: TodayTaskResponse['children'] }

/**
 * A block's whole list in the inspector: the block's own head, then every row on two lines, three on a phone.
 * A row opened takes the panel, with "‹ Late 3 of 7" back and ↑ ↓ along the list. A row that
 * leaves the list goes at once, and the panel closes when none is left.
 */
function TaskList({
  title,
  badge,
  tasks,
  read,
  headAction,
  marker,
  action,
  ticks = false,
}: {
  title: string
  badge: { icon: ComponentType<{ size?: number; className?: string }>; tint: string }
  tasks: readonly Listed[]
  /** The lists it is made of: it says so when they could not be read. */
  read: readonly Pick<UseQueryResult, 'data' | 'error' | 'refetch'>[]
  headAction?: ReactNode
  marker: (t: Listed) => ReactNode
  /** A row's action; `done`, when it is pressed on the row's own page, goes back to the list. */
  action: (t: Listed, done?: () => void) => ReactNode
  /** The action is one tick, not buttons. */
  ticks?: boolean
}) {
  const today = useAccountToday()
  const close = useCloseInspector()
  const go = useInspectorGo()
  const failed = read.filter(isUnread)
  const empty = read.every((r) => r.data !== undefined) && tasks.length === 0
  useEffect(() => {
    if (!empty) return
    close()
    // What opened it may have gone with its last row.
    focusBlock(title, 'Planned for today')
  }, [empty, close, title])
  const among = tasks.map((t) => ({ type: 'task' as const, id: t.id }))
  return (
    <>
      <ListHead
        badge={badge}
        title={title}
        count={failed.length > 0 ? undefined : tasks.length}
        action={headAction}
      />
      {failed.length > 0 && (
        <BlockFailed what="tasks" onRetry={() => failed.forEach((r) => void r.refetch())} />
      )}
      <ul className="flex flex-col p-1.5">
        {tasks.map((t) => {
          const ticked = ticks && !t.children
          return (
            <li
              key={t.id}
              data-list-row={t.id}
              className={`grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-control px-2.5 py-2 hover:bg-hover ${ticked ? 'max-lg:grid-cols-[16px_minmax(0,1fr)_auto_auto]' : ''}`}
            >
              <span className="flex">
                {t.children ? (
                  <ProgressSquare status={t.status} children={t.children} />
                ) : (
                  <StatusMark status={t.status} size={16} />
                )}
              </span>
              <button
                type="button"
                onClick={() =>
                  go?.({ type: 'task', id: t.id }, among, (thing, back) => {
                    const row = tasks.find((r) => r.id === thing.id)
                    return row && !row.children ? action(row, back) : null
                  })
                }
                className="flex min-w-0 items-center gap-1.5 text-left text-ui text-ink hover:underline max-lg:tap max-lg:text-row"
              >
                <span data-row-title title={t.title} className="line-clamp-2 min-w-0 wrap-anywhere">
                  {t.title}
                </span>
                {t.repeat && <RepeatMark repeat={t.repeat} today={today} />}
              </button>
              {marker(t)}
              <div
                // Under the name, which keeps the width. On a phone the buttons have a line of
                // their own, from where the name starts and as high as a finger needs; a tick
                // stands at the row's end, beside both lines.
                className={`col-span-2 col-start-2 flex min-w-0 items-center justify-between gap-x-3 gap-y-1 ${ticked ? 'max-lg:contents' : t.children ? '' : 'max-lg:flex-col max-lg:items-start'}`}
              >
                <span className="col-span-2 col-start-2 row-start-2 flex max-w-full min-w-0">
                  <PathAndPerson
                    task={{
                      ...t,
                      parentId: t.path.at(-1)?.id ?? null,
                      parentTitle: t.path.at(-1)?.title ?? null,
                    }}
                    person={t.assignee}
                  />
                </span>
                {t.children ? (
                  <span className="text-meta text-muted tabular-nums">
                    {t.children.done}/{t.children.counted}
                  </span>
                ) : (
                  <span className="col-start-4 row-span-2 row-start-1 flex shrink-0 items-center max-lg:min-h-11">
                    {action(t)}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function InProgressList() {
  const day = useAccountToday()
  const timeZone = useTimeZone()
  const today = useQuery(todayQuery(day))
  return (
    <TaskList
      title="In progress"
      badge={{ icon: InProgressIcon, tint: 'bg-go-bg text-go' }}
      tasks={todaySegments(today.data ?? []).inProgress}
      read={[today]}
      marker={(t) => <DueChip dueAt={t.dueAt} today={day} timeZone={timeZone} onPhone />}
      action={(t, done) => <DoneAct task={t} done={done} />}
      ticks
    />
  )
}

function LateList() {
  const day = useAccountToday()
  const timeZone = useTimeZone()
  const today = useQuery(todayQuery(day))
  const actions = useTaskActions()
  const overdue = todaySegments(today.data ?? []).overdue
  return (
    <TaskList
      title="Late"
      badge={{ icon: FlagIcon, tint: 'bg-stop-bg text-stop' }}
      tasks={overdue}
      read={[today]}
      headAction={
        <MoveAllMenu
          overdue={overdue}
          day={day}
          onMoveAll={(ids, to) => void actions.planAll(ids, to, day)}
        />
      }
      marker={(t) => <DueChip dueAt={t.dueAt} today={day} timeZone={timeZone} onPhone />}
      action={(t, done) => <PlanAct task={t} day={day} done={done} />}
    />
  )
}

function ReadyList() {
  const day = useAccountToday()
  const ready = useQuery(readyQuery(day))
  // As the block offers them: not what Today's left column already lists.
  const listed = useQuery(todayQuery(day)).data ?? []
  return (
    <TaskList
      title="Ready to start"
      badge={{ icon: ToDoIcon, tint: 'bg-task-bg text-task' }}
      tasks={offeredReady(ready.data ?? [], listed)}
      read={[ready]}
      marker={() => <span />}
      action={(t, done) => <ReadyActions task={t} day={day} done={done} />}
    />
  )
}

// A row's action is its own write: it acts from the row's own page too, after the list is gone
// from the panel, and then goes back to it (`done`).
function DoneAct({ task, done }: { task: Listed; done?: (() => void) | undefined }) {
  const actions = useTaskActions()
  return (
    <>
      <DoneButton
        id={task.id}
        title={task.title}
        onDone={() => actions.setStatus(task.id, 'done', done)}
      />
    </>
  )
}

function PlanAct({
  task,
  day,
  done,
}: {
  task: Listed
  day: string
  done?: (() => void) | undefined
}) {
  const actions = useTaskActions()
  return (
    <>
      <PlanButtons
        task={task}
        day={day}
        onMove={(id, to) => actions.patch(id, { scheduledOn: to }, done)}
      />
    </>
  )
}

/** Today's full lists, for the inspector. */
export const todayLists: InspectorList[] = [
  { name: TODAY_LISTS.inProgress, label: 'Today', icon: PLACE_ICON.today, Body: InProgressList },
  { name: TODAY_LISTS.late, label: 'Today', icon: PLACE_ICON.today, Body: LateList },
  { name: TODAY_LISTS.ready, label: 'Today', icon: PLACE_ICON.today, Body: ReadyList },
]
