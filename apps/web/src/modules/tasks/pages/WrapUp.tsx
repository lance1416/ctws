import type { TaskId } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { isGone, isUnread } from '../../../platform/http/gone'
import { dayIn, longDay, weekdayDay, ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { usePhone } from '../../../platform/ui/phone'
import { useTimeZone } from '../../../shell/auth'
import { UnreadPane } from '../../../shell/detail'
import { useShowInInspector } from '../../../shell/inspector'
import { MORE_PATH, PhoneHead } from '../../../shell/layout'
import { useRegistry } from '../../../shell/registry'
import { A_DAY } from '../logic/ownWrites'
import { isFromToday } from '../logic/wrapUp'
import { dayTasksQuery, taskQuery, untouchedPlanQuery } from '../api'
import { TaskDetail } from '../components/TaskDetail'
import { leaveTask, useTaskParam } from '../components/tree/useTreeParams'
import { useRowPane, useRowRefs } from '../components/useRowPane'
import { useNotTouched } from '../hooks/useNotTouched'
import { AlsoThatDay } from './wrapUp/AlsoThatDay'
import { Dropped, Finished, Moved, NothingDone } from './wrapUp/DayTasks'
import type { OpensTask } from './wrapUp/DayRow'
import { NotTouched } from './wrapUp/NotTouched'

/**
 * A day wrapped up: what it finished, moved and dropped, its own note, what else it held, and what
 * was planned and not touched. Only the note is written. Any day up to today, by `?day=`.
 */
export function WrapUp() {
  const today = ymd(useNow(), useTimeZone())
  const [params] = useSearchParams()
  // The day it was opened on: past midnight it is still that day being wrapped up.
  const [opened] = useState(today)
  // As it was opened: a task shown from here is a step of its own, which says nothing of it.
  const { state } = useLocation()
  const [back] = useState(
    isFromToday(state) ? { to: '/today', label: 'Today' } : { to: MORE_PATH, label: 'More' },
  )
  const asked = dayIn(params.get('day'))
  const day = asked && asked <= today ? asked : opened
  return <DayWrapUp key={day} day={day} today={today} back={back} />
}

function DayWrapUp({
  day,
  today,
  back,
}: {
  day: string
  today: string
  /** Where a phone goes back to. */
  back: { to: string; label: string }
}) {
  const phone = usePhone()
  const { DayNote } = useRegistry()
  const tasks = useQuery(dayTasksQuery(day))
  const plan = useQuery(untouchedPlanQuery(day))
  const untouched = useNotTouched({ day, isToday: day === today, tasks: plan.data ?? [] })
  const { openId, setOpenId } = useTaskParam()
  const inspect = useShowInInspector()
  const refs = useRowRefs()
  const listed = [
    ...(tasks.data?.projects.flatMap((p) => p.finished) ?? []),
    ...(tasks.data?.moved ?? []),
    ...(tasks.data?.dropped ?? []),
    ...untouched.rows,
  ]
  const pane = useRowPane({
    rows: refs,
    tasks: listed,
    settled: tasks.isSuccess && plan.isSuccess,
    openId,
    setOpenId,
    heading: () => document.getElementById('wrap-up-heading'),
    leavesBy: A_DAY,
  })
  const opened = useQuery({ ...taskQuery(openId as TaskId), enabled: openId !== null && !phone })
  const opens: OpensTask = {
    openId,
    open: (id) => (phone ? inspect({ type: 'task', id }) : setOpenId(id)),
    rowRef: refs.ref,
  }

  const isToday = day === today
  const data = tasks.data
  const empty =
    data !== undefined &&
    data.projects.length === 0 &&
    data.moved.length === 0 &&
    data.dropped.length === 0
  const finished = empty ? (
    <NothingDone isToday={isToday} />
  ) : (
    <Finished day={tasks} opens={opens} />
  )
  const moved = data && data.moved.length > 0 && <Moved tasks={data.moved} opens={opens} />
  const dropped = data && data.dropped.length > 0 && <Dropped tasks={data.dropped} opens={opens} />
  const note = DayNote && <DayNote day={day} />
  const also = <AlsoThatDay day={day} isToday={isToday} />
  const notTouched = (
    <NotTouched
      day={day}
      today={today}
      plan={plan}
      rows={untouched.rows}
      opens={opens}
      planFor={(id, to) => {
        pane.focus.expect(id)
        untouched.planFor(id, to, () => pane.focus.drop(id))
      }}
    />
  )

  if (phone)
    return (
      <div className="flex flex-col gap-3">
        <PhoneHead title={`Wrap up ${weekdayDay(day, today)}`} back={back} />
        {finished}
        {note}
        {moved}
        {dropped}
        {also}
        {notTouched}
      </div>
    )
  return (
    <div className="flex w-full flex-col gap-3.5">
      <header className="flex items-center gap-3.5">
        <h1
          id="wrap-up-heading"
          tabIndex={-1}
          className="flex-1 text-title text-ink focus:outline-none"
        >
          Wrap up {longDay(day, today)}
        </h1>
        {isToday && <Clock />}
      </header>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
        <div className="flex min-w-0 flex-col gap-3">
          {finished}
          {moved}
          {dropped}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          {note}
          {also}
          {notTouched}
        </div>
      </div>
      {pane.openTask && isUnread(opened) && !isGone(opened.error) && (
        <UnreadPane
          label="Task details"
          what="task"
          onRetry={() => void opened.refetch()}
          onClose={pane.close}
          under={{ title: pane.openTask.title, leave: leaveTask }}
        />
      )}
      {pane.openTask && opened.data && (
        <TaskDetail task={opened.data} steps={pane.steps} onClose={pane.close} />
      )}
    </div>
  )
}

function Clock() {
  return <span className="font-mono text-ui text-muted">{clockTime(useNow(), useTimeZone())}</span>
}
