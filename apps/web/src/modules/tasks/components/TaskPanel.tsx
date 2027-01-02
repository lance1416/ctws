import { Fragment, useContext, useState, type ReactNode } from 'react'
import { MAX_TASK_DEPTH, type TaskResponse } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { dayPhrase, ymd } from '../../../platform/time/dates'
import { DUE_CHIP } from '../../../platform/time/dueTone'
import { useNow } from '../../../platform/time/useNow'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  CopyLinkIcon,
  FlagIcon,
  LockIcon,
  PLACE_ICON,
  RepeatIcon,
  StopRepeatIcon,
  TreeIcon,
} from '../../../platform/ui/icons'
import { InPane } from '../../../platform/ui/onTop'
import { InPanelHead } from '../../../platform/ui/PanelHead'
import { InSheet } from '../../../platform/ui/phone'
import { STATUS_LABEL, StatusMark } from '../../../platform/ui/StatusMark'
import { type Action, useActions } from '../../../shell/actions'
import { useTimeZone } from '../../../shell/auth'
import { DAY_MEANS, DayMenu } from '../../../shell/dates'
import { Connections } from '../../../shell/connections'
import { ProjectSquare } from '../../../shell/projects'
import { useCopyLink } from '../../../shell/thing'
import { ReminderChip, useRemind } from '../../../shell/reminders'
import { WebLinksBlock } from '../../../shell/webLinks'
import { Timeline } from '../../../shell/timeline'
import { patchTask, WRITE_AWAITS } from '../api'
import { useSeen } from '../hooks/useSeen'
import { useTaskActions } from '../hooks/useTaskActions'
import { openHref } from '../logic/crumb'
import { dueFrom, dueParts, instantPhrase, lateNote } from '../logic/dueDates'
import { isFinished } from '../logic/status'
import { addChildOf, deleteOf, moveOf, remindOf, statusToDo } from '../logic/toDo'
import { treeDue } from '../logic/tree/treeDue'
import { DependencyRows } from './Dependencies'
import { CreateTaskDialog } from './CreateTaskDialog'
import { Field, FIELDS } from './InspectorField'
import { MoveTask } from './MoveTask'
import { ProgressSquare } from './ProgressSquare'
import { PersonField, useAssignToMe } from './TaskPerson'
import { RepeatField } from './RepeatField'
import { StageDot, StagePicker } from './StageField'
import { StatusPicker } from './StatusPicker'
import { Subtasks } from './Subtasks'
import { TaskMore } from './TaskMore'
import { TaskNotes } from './TaskNotes'
import { TaskTitle } from './TaskTitle'
import { useIsDeleted } from './useRowPane'
import { useTaskPlace } from './useTaskPlace'
import { ThingName } from '../../../shell/inspector'

/**
 * One task: each field changed where it is read and saved at once, the way back offered at the foot
 * of the window. A field with nothing in it says how to fill it. A parent's status is its children's,
 * and it has no plan of its own.
 */
export function TaskPanel({
  task,
  onDelete,
  onLeaveNotes,
  act,
}: {
  task: TaskResponse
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
  const { project, steps, counts, subtasks, stages, height } = useTaskPlace(task)
  const { pathname } = useLocation()

  // As a row's changes: shown at once, with Undo, or Retry when the save fails.
  const actions = useTaskActions()
  useSeen(task)
  const remind = useRemind()
  const [waiting, setWaiting] = useState(false)
  const [moving, setMoving] = useState(false)
  const [adding, setAdding] = useState(false)
  const copyLink = useCopyLink()
  const assignToMe = useAssignToMe({ task, assign: actions.assign })
  const [repeating, setRepeating] = useState(false)
  const stopRepeat = useMutation({
    mutationFn: () => patchTask(task.id, { repeat: null }),
    meta: { changes: ['task'], awaits: WRITE_AWAITS },
  })

  // A deadline whose day has gone says how late, in the row's words; a finished task is never
  // late, as on its row. Missed, or due today or tomorrow, it wears the row's chip.
  const late = lateNote(task, timeZone, now)
  const due = treeDue({ dueAt: task.dueAt, status: task.status }, today, timeZone)
  const dueReading = (() => {
    if (!task.dueAt) return null
    const exact = instantPhrase(task.dueAt, today, timeZone)
    return late ? `${exact}, ${late}` : exact
  })()

  // Its "…", and the same in search. Under a repeating task or at the last level nothing fits.
  const depth = steps.filter((step) => step.type === 'task').length + 1
  const canHold = !task.repeat && depth < MAX_TASK_DEPTH
  const acts: Action[] = [
    remindOf(() => remind({ type: 'task', id: task.id, title: task.title })),
    ...(canHold ? [addChildOf(() => setAdding(true))] : []),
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
    ...(assignToMe ? [{ id: 'task.assignToMe', ...assignToMe }] : []),
    {
      id: 'task.copyLink',
      label: 'Copy link',
      icon: CopyLinkIcon,
      run: () => void copyLink({ type: 'task', id: task.id }),
    },
    deleteOf(onDelete),
  ]
  const isCovered = useContext(InPane)?.isCovered
  useActions(() =>
    isCovered
      ? null
      : {
          at: 'selected',
          title: task.title,
          actions: [
            // A parent's status is its children's.
            ...(counts ? [] : statusToDo(task.status, (next) => actions.setStatus(task.id, next))),
            ...acts,
          ],
        },
  )

  const inSheet = useContext(InSheet)
  const isDeleted = useIsDeleted(task.id)
  return (
    <div className="flex flex-col gap-4">
      <div>
        <InPanelHead>
          {/* It has no page of its own: this shows it in its project. Not offered on that page,
              where it already is. */}
          {pathname !== `/projects/${task.projectId}` && !inSheet && (
            <Link
              to={openHref(task.projectId, task.id)}
              aria-label="Show in project"
              title="Show in project"
              className={ICON_BUTTON}
            >
              <TreeIcon size={16} aria-hidden="true" />
            </Link>
          )}
          <TaskMore acts={acts} />
        </InPanelHead>
        <TaskTitle
          key={task.id}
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
        {/* Where it is, under its name. */}
        <div className="mt-1 flex min-w-0 items-center gap-1.5 pl-7">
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
        </div>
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
        <PersonField task={task} assign={actions.assign} />
        {!counts && (
          <Field icon={<PLACE_ICON.calendar size={16} aria-hidden="true" />} name="Planned">
            <DayMenu
              name="Planned"
              means={DAY_MEANS.planned}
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
            means={DAY_MEANS.due}
            {...dueParts(task.dueAt, timeZone)}
            today={today}
            onChange={(next) => actions.patch(task.id, { dueAt: dueFrom(next, timeZone) })}
          >
            {dueReading ? (
              <span
                data-detail-due={due?.tone ?? 'none'}
                className={`tabular-nums ${
                  due && due.tone !== 'quiet'
                    ? `rounded-control px-2 py-0.5 ${DUE_CHIP[due.tone]}`
                    : ''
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
        <Subtasks
          counts={counts}
          subtasks={subtasks}
          onStatus={actions.setStatus}
          onAdd={canHold ? () => setAdding(true) : null}
        />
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
          <WebLinksBlock
            owner={{ type: 'task', id: task.id }}
            title={task.title}
            projectId={task.projectId}
          />

          {/* Who or what it is about, after its own fields. */}
          <div className="-mx-5 [--pane-edge:1.25rem]">
            <Connections
              of={{ type: 'task', id: task.id, title: task.title, projectId: task.projectId }}
              inPane
            />
          </div>

          <Timeline of={{ type: 'task', id: task.id }} made={task} />
        </>
      )}
      {adding && (
        <CreateTaskDialog
          projectId={task.projectId}
          parentId={task.id}
          onClose={() => setAdding(false)}
        />
      )}
      {moving && <MoveTask task={task} height={height} onClose={() => setMoving(false)} />}
    </div>
  )
}
