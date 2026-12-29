import { Fragment, useContext, useState, type ReactNode } from 'react'
import type { TaskResponse } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import {
  dayEndIso,
  dayPhrase,
  fromDayTimeInput,
  toDayTimeInput,
  ymd,
} from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { DetailHead } from '../../../platform/ui/DetailPane'
import {
  FlagIcon,
  LockIcon,
  OpenFullIcon,
  PLACE_ICON,
  RemoveIcon,
  RepeatIcon,
  StopRepeatIcon,
} from '../../../platform/ui/icons'
import { InSheet } from '../../../platform/ui/phone'
import { STATUS_LABEL, StatusMark } from '../../../platform/ui/StatusMark'
import { useActions } from '../../../shell/actions'
import { useTimeZone } from '../../../shell/auth'
import { DayMenu, type DayAndTime } from '../../../shell/dates'
import { LinkedChips } from '../../../shell/links'
import { ProjectSquare } from '../../../shell/projects'
import { ReminderChip, useRemind } from '../../../shell/reminders'
import { ResourcesBlock } from '../../../shell/resources'
import { Timeline } from '../../../shell/timeline'
import { patchTask, WRITE_AWAITS } from '../api'
import { useTaskActions } from '../hooks/useTaskActions'
import { openHref } from '../logic/crumb'
import { instantPhrase, lateNote } from '../logic/dueDates'
import { isFinished } from '../logic/status'
import { moveOf, remindOf, statusToDo } from '../logic/toDo'
import { treeDue } from '../logic/tree/treeDue'
import { DependencyRows } from './Dependencies'
import { Field, FIELDS } from './InspectorField'
import { MoveTask } from './MoveTask'
import { ProgressSquare } from './ProgressSquare'
import { RepeatField } from './RepeatField'
import { StageDot, StagePicker } from './StageField'
import { StatusPicker } from './StatusPicker'
import { TaskMore } from './TaskMore'
import { TaskNotes } from './TaskNotes'
import { TaskTitle } from './TaskTitle'
import { useIsDeleted } from './useRowPane'
import { useTaskPlace } from './useTaskPlace'
import { ThingName } from '../../../shell/inspector'

const DUE_CHIP = {
  soon: 'rounded-control bg-warn-bg px-2 py-0.5 text-warn-t',
  late: 'rounded-control bg-stop-bg px-2 py-0.5 text-stop-t',
} as const

/**
 * One task: each field changed where it is read and saved at once, the way back offered at the foot
 * of the window. A field with nothing in it says how to fill it. A parent's status is its children's,
 * and it has no plan of its own.
 */
export function TaskPanel({
  task,
  onClose,
  onDelete,
  onLeaveNotes,
  act,
}: {
  task: TaskResponse
  onClose: () => void
  /** Asks before deleting it, from the "…". */
  onDelete: () => void
  /** Esc in the notes: the keys go back to the panel, which a second Esc closes. */
  onLeaveNotes: () => void
  /** Opened from a list in the inspector: that list's action, under the facts. */
  act?: ReactNode
}) {
  const timeZone = useTimeZone()
  const now = useNow()
  const today = ymd(now, timeZone)
  const { project, steps, counts, stages, height } = useTaskPlace(task)
  const { pathname } = useLocation()

  // As a row's changes: shown at once, with Undo, or Retry when the save fails.
  const actions = useTaskActions()
  const remind = useRemind()
  const [waiting, setWaiting] = useState(false)
  const [moving, setMoving] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const stopRepeat = useMutation({
    mutationFn: () => patchTask(task.id, { repeat: null }),
    meta: { changes: ['task'], awaits: WRITE_AWAITS },
  })

  /** The deadline as set in the menu, on the account's clock: with no time, the end of its day. */
  const setDue = (next: DayAndTime | null) =>
    actions.patch(task.id, {
      dueAt: !next
        ? null
        : next.time
          ? fromDayTimeInput(`${next.day}T${next.time}`, timeZone)
          : dayEndIso(next.day, timeZone),
    })
  const [dueDay, dueTime] = task.dueAt
    ? (toDayTimeInput(task.dueAt, timeZone).split('T') as [string, string])
    : [null, null]

  // A deadline whose day has gone says how late, in the row's words; a finished task is never
  // late, as on its row. Within the week, or missed, it wears the row's chip.
  const late = lateNote(task, timeZone, now)
  const due = treeDue({ dueAt: task.dueAt, status: task.status }, today, timeZone)
  const dueReading = (() => {
    if (!task.dueAt) return null
    const exact = instantPhrase(task.dueAt, today, timeZone)
    return late ? `${exact}, ${late}` : exact
  })()

  useActions(() => ({
    at: 'selected',
    title: task.title,
    actions: [
      // A parent's status is its children's.
      ...(counts ? [] : statusToDo(task.status, (next) => actions.setStatus(task.id, next))),
      remindOf(() => remind({ type: 'task', id: task.id, title: task.title })),
      ...(task.repeat
        ? [
            {
              id: 'task.editRepeat',
              label: 'Edit repeat',
              icon: RepeatIcon,
              run: () => setRepeating(true),
            },
            {
              id: 'task.stopRepeat',
              label: 'Stop repeating',
              icon: StopRepeatIcon,
              run: () => stopRepeat.mutate(),
            },
          ]
        : []),
      { id: 'task.waitOn', label: 'Waiting on…', icon: LockIcon, run: () => setWaiting(true) },
      moveOf(() => setMoving(true)),
      { id: 'task.delete', label: 'Delete…', icon: RemoveIcon, stop: true, run: onDelete },
    ],
  }))

  const inSheet = useContext(InSheet)
  const isDeleted = useIsDeleted(task.id)
  return (
    <div className="flex flex-col gap-4">
      <div>
        <DetailHead
          kind={
            <>
              {project && <ProjectSquare project={project} />}
              <span
                data-detail-path
                title={steps.map((step) => step.title).join(' / ')}
                className="truncate text-ui text-muted"
              >
                {steps.map(({ type, id, title }, i) => (
                  <Fragment key={id}>
                    {i > 0 && ' / '}
                    <ThingName type={type} id={id}>
                      {title}
                    </ThingName>
                  </Fragment>
                ))}
              </span>
            </>
          }
          trailing={
            <>
              {/* No page of its own: its full page is its project's, with it open there. Not
                  offered on that page, where it already is. */}
              {pathname !== `/projects/${task.projectId}` && !inSheet && (
                <Link
                  to={openHref(task.projectId, task.id)}
                  aria-label="Open full page"
                  title="Open full page"
                  className={ICON_BUTTON}
                >
                  <OpenFullIcon size={16} aria-hidden="true" />
                </Link>
              )}
              <TaskMore
                task={task}
                onEditRepeat={() => setRepeating(true)}
                onStopRepeat={() => stopRepeat.mutate()}
                onWaitOn={() => setWaiting(true)}
                onMove={() => setMoving(true)}
                onDelete={onDelete}
              />
            </>
          }
          onClose={onClose}
        />
        <TaskTitle
          mark={
            // The status is said in its field below; here it is the row's mark, for the eye.
            <span aria-hidden="true" className="mt-[0.2em] flex shrink-0">
              {counts ? (
                <ProgressSquare status={task.status} children={counts} size={20} />
              ) : (
                <StatusMark status={task.status} />
              )}
            </span>
          }
          task={task}
          settled={isFinished(task.status)}
          onRename={(title) => actions.rename(task.id, title)}
        />
        <ReminderChip thing={{ type: 'task', id: task.id, title: task.title }} className="mt-2" />
      </div>

      <dl className={FIELDS}>
        <Field icon={<StatusMark status={task.status} size={16} />} name="Status">
          {counts ? (
            // Its children's to change.
            <span className="text-ui text-ink">{STATUS_LABEL[task.status]}</span>
          ) : (
            <StatusPicker
              status={task.status}
              onPick={(next) => actions.setStatus(task.id, next)}
            />
          )}
        </Field>
        {!counts && (
          <Field icon={<PLACE_ICON.calendar size={16} aria-hidden="true" />} name="Planned">
            <DayMenu
              name="Planned"
              value={task.scheduledOn}
              today={today}
              onChange={(next) => actions.patch(task.id, { scheduledOn: next?.day ?? null })}
            >
              {task.scheduledOn ? (
                <span className="tabular-nums">{dayPhrase(task.scheduledOn, today)}</span>
              ) : (
                <span className="text-muted">Add a day</span>
              )}
            </DayMenu>
          </Field>
        )}
        <Field icon={<FlagIcon size={16} aria-hidden="true" />} name="Due">
          <DayMenu
            name="Due"
            value={dueDay}
            time={dueTime === '23:59' ? null : dueTime}
            today={today}
            onChange={setDue}
          >
            {dueReading ? (
              <span
                data-detail-due={due?.tone ?? 'none'}
                className={`tabular-nums ${
                  due && (due.tone === 'soon' || due.tone === 'late') ? DUE_CHIP[due.tone] : ''
                }`}
              >
                {dueReading}
              </span>
            ) : (
              <span className="text-muted">Add a day</span>
            )}
          </DayMenu>
        </Field>
        <RepeatField
          task={task}
          parent={!!counts}
          today={today}
          timeZone={timeZone}
          editing={repeating}
          onEditing={setRepeating}
        />
        <Field icon={<StageDot />} name="Stage">
          <StagePicker
            projectId={task.projectId}
            stages={stages}
            value={task.stageId}
            onPick={(stageId) => actions.patch(task.id, { stageId })}
          />
        </Field>
        <DependencyRows
          taskId={task.id}
          title={task.title}
          projectId={task.projectId}
          adding={waiting}
          onAdding={setWaiting}
        />
      </dl>
      {act && <div className="flex flex-wrap items-center gap-1.5">{act}</div>}

      <TaskNotes task={task} onLeave={onLeaveNotes} />

      {/* Deleted elsewhere, it is open for its unsaved words alone: nothing else of it is left. */}
      {!isDeleted && (
        <>
          <ResourcesBlock
            owner={{ type: 'task', id: task.id }}
            title={task.title}
            projectId={task.projectId}
          />

          {/* Who or what it is about, after its own fields. */}
          <LinkedChips of={{ type: 'task', id: task.id }} />

          <Timeline of={{ type: 'task', id: task.id }} />
        </>
      )}
      {moving && <MoveTask task={task} height={height} onClose={() => setMoving(false)} />}
    </div>
  )
}
