import type { Waiting } from '../logic/blockedLabel'
import type { ChildCounts, TaskResponse } from '@ctws/contracts'
import { useState, type ReactNode } from 'react'
import { space } from '../../../platform/http/space'
import { nearDay, shortDay, ymd } from '../../../platform/time/dates'
import { BUTTON, ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { DeleteIcon } from '../../../platform/ui/icons'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { useLongPress } from '../../../platform/ui/useLongPress'
import { useTimeZone } from '../../../shell/auth'
import { DayMenu } from '../../../shell/dates'
import { useTaskActions } from '../hooks/useTaskActions'
import { dueFrom, dueParts } from '../logic/dueDates'
import { isFinished } from '../logic/status'
import { treeDue } from '../logic/tree/treeDue'
import { DueLabel, WaitingOn } from './DueLabel'
import { PlannedDay } from './PlannedDay'
import { ProgressSquare } from './ProgressSquare'
import { NewTag, PersonTag } from './TaskPerson'

/**
 * The inbox's columns, each a decision about the line but the last: a project, a day to do it, a
 * day it is due, when it was captured, then its small actions, delete and "…". Under 920 the day
 * it was captured has no room.
 */
export const INBOX_ROW =
  'grid min-h-9 grid-cols-[minmax(0,1fr)_96px_96px_112px_116px] items-start gap-x-3 px-3 @[920px]/tree:grid-cols-[minmax(0,1fr)_104px_112px_128px_88px_116px]'
const CAPTURED = 'hidden @[920px]/tree:flex'

export function InboxHead() {
  const cell = 'flex h-8 items-center'
  return (
    <div
      role="presentation"
      aria-hidden="true"
      data-tree-head
      className={`${INBOX_ROW} ${TABLE_HEAD}`}
    >
      <span className={cell}>Name</span>
      <span className={cell}>Project</span>
      <span className={cell}>Planned</span>
      <span className={cell}>Due</span>
      <span className={`h-8 items-center ${CAPTURED}`}>Captured</span>
      <span />
    </div>
  )
}

type Decisions = {
  task: TaskResponse
  /** A parent's leaves: its plan is its children's. */
  counts: ChildCounts | undefined
  today: string
  onMove: () => void
  onDelete: () => void
}

/** A row's cells after its name; `more` is its "…". */
export function InboxCells({
  task,
  counts,
  today,
  onMove,
  onDelete,
  more,
}: Decisions & { more: ReactNode }) {
  const captured = ymd(new Date(task.createdAt), useTimeZone())
  // As tall as the row's one line, whatever stands in it.
  const cell = '-my-1.5 flex min-h-8 min-w-0 items-center'
  return (
    <>
      <span className={cell}>
        <button
          type="button"
          // A row is one tab stop: M moves it.
          tabIndex={-1}
          aria-label={`Move “${task.title}” to…`}
          onClick={onMove}
          className="inline-flex h-7 items-center rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover"
        >
          Move to…
        </button>
      </span>
      <OwnPresses className={cell}>
        {!counts && !isFinished(task.status) && <PlanMenu task={task} today={today} />}
      </OwnPresses>
      <OwnPresses className={cell}>
        <DueMenu task={task} today={today} />
      </OwnPresses>
      <span data-row-captured className={`h-5 items-center text-meta text-muted ${CAPTURED}`}>
        {nearDay(captured, today) ?? shortDay(captured, today)}
      </span>
      <span className={`${cell} justify-end`}>
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Delete “${task.title}”`}
          title="Delete"
          onClick={onDelete}
          className={ICON_BUTTON}
        >
          <DeleteIcon size={16} aria-hidden="true" />
        </button>
        {more}
      </span>
    </>
  )
}

/** A press in a menu drawn in the row is the menu's: it neither opens the row nor drags it. */
function OwnPresses({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      className={className}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </span>
  )
}

type Day = {
  task: TaskResponse
  today: string
  /** Drawn as a button. */
  framed?: boolean
}

/** Drawn as a button, on a phone beside others. */
const FRAMED =
  'flex min-h-8 max-w-full items-center rounded-control border border-line px-2.5 text-left text-ui text-ink hover:bg-hover max-lg:tap'

const NONE = <span className="text-meta text-muted">Add a day</span>

function PlanMenu({ task, today, framed = false }: Day) {
  const actions = useTaskActions()
  return (
    <DayMenu
      name={`Planned, “${task.title}”`}
      value={task.scheduledOn}
      today={today}
      inRow
      {...(framed && { chip: FRAMED })}
      onChange={(next) => actions.patch(task.id, { scheduledOn: next?.day ?? null })}
    >
      {framed && !task.scheduledOn && <span className="sr-only">Planned, “{task.title}”: </span>}
      {task.scheduledOn ? <PlannedDay day={task.scheduledOn} today={today} named={framed} /> : NONE}
      {framed && task.scheduledOn && <span className="sr-only">, “{task.title}”</span>}
    </DayMenu>
  )
}

function DueMenu({
  task,
  today,
  framed = false,
  startOpen = false,
}: Day & { startOpen?: boolean }) {
  const timeZone = useTimeZone()
  const actions = useTaskActions()
  const due = treeDue({ dueAt: task.dueAt, status: task.status }, today, timeZone)
  return (
    <DayMenu
      name={`Due, “${task.title}”`}
      {...dueParts(task.dueAt, timeZone)}
      today={today}
      inRow
      {...(framed && { chip: FRAMED })}
      startOpen={startOpen}
      onChange={(next) => actions.patch(task.id, { dueAt: dueFrom(next, timeZone) })}
    >
      {framed && !due && <span className="sr-only">Due, “{task.title}”: </span>}
      {due ? <DueLabel due={due} named={framed} /> : NONE}
      {framed && due && <span className="sr-only">, “{task.title}”</span>}
    </DayMenu>
  )
}

/**
 * A line of the inbox on a phone: its name over what is decided about it. Its "…" (`menu`), which
 * holding the line opens too, has the day it is due by while there is none.
 */
export function InboxPhoneRow({
  task,
  counts,
  indent,
  waiting,
  today,
  onDone,
  onOpen,
  onMove,
  onDelete,
  menu,
}: Decisions & {
  indent: number
  /** What it waits on. */
  waiting: Waiting | null
  onDone: () => void
  onOpen: () => void
  menu: (at: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onDue: (() => void) | undefined
  }) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [dating, setDating] = useState(false)
  const hold = useLongPress()
  const done = isFinished(task.status)
  return (
    <li
      data-phone-tree-row={task.id}
      style={{ paddingLeft: 4 + indent }}
      className="relative flex items-start gap-1 border-b border-line pr-1.5 select-none"
      {...hold(() => setOpen(true))}
    >
      {counts ? (
        <span className="grid size-11 shrink-0 place-items-center">
          <ProgressSquare status={task.status} children={counts} size={20} />
        </span>
      ) : (
        <button
          type="button"
          onClick={onDone}
          aria-label={done ? `Not done “${task.title}”` : `Done “${task.title}”`}
          className="grid size-11 shrink-0 place-items-center"
        >
          <StatusMark status={task.status} size={20} />
        </button>
      )}
      <div className="flex min-w-0 flex-1 flex-col pb-2.5">
        <div className="flex items-center">
          <button
            type="button"
            data-handle-id={task.id}
            onClick={onOpen}
            className="flex min-h-11 min-w-0 flex-1 items-center text-left"
          >
            <span
              data-row-title
              className={`truncate text-row ${done ? 'text-muted' : 'text-ink'} ${
                task.status === 'cancelled' ? 'line-through' : ''
              }`}
            >
              <NewTag task={task} />
              {task.title}
            </span>
          </button>
          {menu({
            open,
            onOpenChange: setOpen,
            onDue: task.dueAt || dating ? undefined : () => setDating(true),
          })}
        </div>
        {space.team && (
          <span className="-mt-2 mb-2 flex min-w-0">
            <PersonTag person={task.assignee} />
          </span>
        )}
        {waiting && (
          <span className="-mt-2 mb-2 flex min-w-0">
            <WaitingOn on={waiting} />
          </span>
        )}
        <div className="flex min-w-0 items-start">
          {/* Those that do not fit go under; Delete stays at the end of the first line. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-3">
            <button
              type="button"
              aria-label={`Move “${task.title}” to…`}
              onClick={onMove}
              className={BUTTON.small}
            >
              Move to…
            </button>
            {!counts && !done && <PlanMenu task={task} today={today} framed />}
            {(task.dueAt || dating) && (
              <DueMenu task={task} today={today} framed startOpen={dating} />
            )}
          </div>
          <button
            type="button"
            aria-label={`Delete “${task.title}”`}
            onClick={onDelete}
            className={`${ICON_BUTTON} -my-1.5 shrink-0`}
          >
            <DeleteIcon size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  )
}
