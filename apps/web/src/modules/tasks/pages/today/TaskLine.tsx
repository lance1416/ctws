import { DUE_CHIP } from '../../../../platform/time/dueTone'
import { UNDERLINE } from '../../../../platform/ui/buttonStyles'
import type { TaskId, TodayTaskResponse, Who } from '@ctws/contracts'
import type { ComponentProps, KeyboardEvent, ReactNode } from 'react'
import { space } from '../../../../platform/http/space'
import { useSaveGate } from '../../../../platform/http/online'
import { GATED, ICON_BUTTON } from '../../../../platform/ui/buttonStyles'
import { usePhone } from '../../../../platform/ui/phone'
import { MarkDoneIcon, FlagIcon } from '../../../../platform/ui/icons'
import { ProjectSquare, useEveryProject } from '../../../../shell/projects'
import { ProgressSquare } from '../../components/ProgressSquare'
import { StatusButton } from '../../components/StatusControls'
import { NewTag, PersonTag } from '../../components/TaskPerson'
import { WaitingBadge } from '../../components/TaskRowParts'
import { blockedLabel } from '../../logic/blockedLabel'
import { isFinished, type StatusMove, toggleDoneTarget } from '../../logic/status'
import { RepeatMark } from '../../components/RepeatEditor'
import { dueMark } from '../../logic/todayMarks'
import { ThingName } from '../../../../shell/inspector'

/**
 * The columns every list on Today shares: status; the title, with where it sits on a second line
 * under it; its mark; and what can be done about it. A row without one of them leaves that cell
 * empty; nothing moves left. Below the desk width the mark gives way to the title.
 */
export const LINE = `grid min-h-9.5 ${
  // A team's rows have whose it is in a column of its own, before the mark.
  space.team
    ? 'grid-cols-[16px_minmax(0,1fr)_104px_112px_220px]'
    : 'grid-cols-[16px_minmax(0,1fr)_112px_220px]'
} items-center gap-x-3 rounded-control px-2.5 py-1.5 hover:bg-hover max-lg:grid-cols-[16px_minmax(0,1fr)_auto]`

/** A task's title over where it sits: the second line is quieter, so it never competes. */
export function TitleOver({ title, under }: { title: ReactNode; under: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      {title}
      {under}
    </span>
  )
}

/** The second line: the project's square and the task it sits under, else the project's name. */
export function TaskPath({
  task,
  opens = true,
}: {
  task: Pick<TodayTaskResponse, 'projectId' | 'projectName' | 'parentId' | 'parentTitle'>
  /** It opens what it names: not in a row that is one press. */
  opens?: boolean
}) {
  const where = task.parentTitle ?? task.projectName
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === task.projectId)
  // On a phone the row is one press; the task's own page leads on from there.
  const phone = usePhone()
  return (
    <span
      data-row-path
      className="inline-flex max-w-full min-w-0 items-center gap-1.5 text-meta text-muted"
    >
      {project && (
        <span data-project-square={project.id} className="contents">
          <ProjectSquare project={project} />
        </span>
      )}
      {opens && !phone ? (
        <ThingName
          {...(task.parentId && task.parentTitle !== null
            ? { type: 'task', id: task.parentId }
            : { type: 'project', id: task.projectId })}
          title={where}
          className={`truncate ${UNDERLINE}`}
        >
          {where}
        </ThingName>
      ) : (
        <span className="truncate">{where}</span>
      )}
    </span>
  )
}

/** The second line where the row has no column for whose it is: that stands after where it sits. */
export function PathAndPerson({
  task,
  person,
}: {
  task: ComponentProps<typeof TaskPath>['task']
  person: Who | null
}) {
  if (!space.team) return <TaskPath task={task} />
  return (
    <span className="flex max-w-full min-w-0 items-center gap-3">
      <TaskPath task={task} />
      <span className="flex max-w-[60%] shrink-0">
        <PersonTag person={person} />
      </span>
    </span>
  )
}

/**
 * When it is due, a chip in a column of its own; empty when it is due on no day. Also on the
 * workbench's Now, and in the full lists, whose rows have the room for it on a phone too.
 */
export function DueChip({
  dueAt,
  today,
  timeZone,
  onPhone = false,
}: {
  dueAt: string | null
  today: string
  timeZone: string
  onPhone?: boolean
}) {
  const mark = dueMark(dueAt, today, timeZone)
  if (!mark) return <span className="max-lg:hidden" />
  return (
    <span
      data-row-mark
      className={`inline-flex h-5.5 items-center gap-1 justify-self-start rounded-control px-2 text-meta font-medium whitespace-nowrap ${onPhone ? '' : 'max-lg:hidden'} ${DUE_CHIP[mark.tone]}`}
    >
      <FlagIcon size={12} aria-hidden="true" />
      {mark.text}
    </span>
  )
}

/**
 * One task on Today, in the shared columns; `action` is the last. A parent has its progress where
 * a leaf has its status, and how many of its children are done where a leaf has its action: its
 * status and its plan are its children's to change.
 */
export function TaskLine({
  task: t,
  today,
  timeZone,
  rowRef,
  onOpen,
  onKeyDown,
  onStatus,
  action,
}: {
  task: TodayTaskResponse
  today: string
  timeZone: string
  /** The title button's ref: the row's focus carrier. */
  rowRef: (el: HTMLElement | null) => () => void
  onOpen: () => void
  onKeyDown: (e: KeyboardEvent) => void
  onStatus: (status: StatusMove) => void
  action: ReactNode
}) {
  const blocked = blockedLabel(t.blockedBy)
  return (
    <li className={`group/line ${LINE}`}>
      {t.children ? (
        <ProgressSquare status={t.status} children={t.children} />
      ) : (
        <span className="relative -m-1.5 flex">
          <StatusButton
            status={t.status}
            title={t.title}
            size={16}
            onClick={() => onStatus(toggleDoneTarget(t.status))}
          />
          {blocked && <WaitingBadge />}
        </span>
      )}
      <TitleOver
        title={
          // A blocked row is quieter but stays: a list that loses tasks cannot be trusted.
          <button
            type="button"
            ref={rowRef}
            data-today-row={t.id}
            onClick={onOpen}
            onKeyDown={onKeyDown}
            title={blocked ?? undefined}
            className={`flex max-w-full min-w-0 items-baseline text-left text-ui ${
              t.status === 'in_progress' ? 'font-medium' : ''
            } ${isFinished(t.status) ? 'text-muted line-through' : blocked ? 'text-muted' : 'text-ink'}`}
          >
            <span data-row-title className="truncate">
              <NewTag task={t} />
              {t.title}
            </span>
            {t.repeat && (
              <span className="ml-1.5 flex shrink-0 self-center">
                <RepeatMark repeat={t.repeat} today={today} />
              </span>
            )}
            {blocked && <span className="sr-only">, {blocked}</span>}
          </button>
        }
        under={<TaskPath task={t} />}
      />
      <PersonTag person={t.assignee} />
      <DueChip dueAt={t.dueAt} today={today} timeZone={timeZone} />
      <span className="justify-self-end">
        {t.children ? (
          <span data-row-children className="text-meta text-muted tabular-nums">
            {t.children.done}/{t.children.counted}
          </span>
        ) : (
          action
        )}
      </span>
    </li>
  )
}

/** In progress's last column: finish it. */
export function DoneButton({
  id,
  title,
  onDone,
}: {
  id: TaskId
  title: string
  onDone: () => void
}) {
  const save = useSaveGate()
  return (
    <button
      type="button"
      data-done-button={id}
      onClick={save.gate(onDone)}
      {...save.props}
      aria-label={`Mark “${title}” done`}
      // It ends its row: the inset around its tick is given back, so the tick's right edge is the
      // row's, where a Start or a carried note ends.
      className={`${ICON_BUTTON} -mr-1.5 ${GATED}`}
    >
      <MarkDoneIcon size={16} aria-hidden="true" />
    </button>
  )
}
