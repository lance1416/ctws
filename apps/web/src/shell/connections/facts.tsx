import type { Connection, ProjectId } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { addDays } from '@ctws/core/day'
import type { ReactNode } from 'react'
import { nearDay, shortDay, weekdayDay, weekdayOf, ymd } from '../../platform/time/dates'
import { howOften, lasted } from '../../platform/time/lengths'
import {
  AlertIcon,
  AwaitingIcon,
  DurationIcon,
  FlagIcon,
  PlacesIcon,
  RepeatIcon,
  ReplyIcon,
  type IconComponent,
} from '../../platform/ui/icons'
import { StageLabel } from '../../platform/ui/StageLabel'
import { STATUS_LABEL } from '../../platform/ui/StatusMark'
import { useEveryProject } from '../projects/api'
import { ProjectSquare } from '../projects/ProjectSquare'
import { useRegistry } from '../registry'
import { KindBadge } from '../search/SearchDialog'

export type Clock = { today: string; timeZone: string }

/** A connected thing's mark: its kind's own, a project's square, else the kind's icon. */
export function ConnectionMark({ thing }: { thing: Connection }) {
  const { Mark } = useRegistry().relationFor(thing.type)
  if (thing.type === 'project') return <ProjectSquare project={{ name: thing.title, ...thing }} />
  return Mark ? <Mark thing={thing} /> : <KindBadge type={thing.type} />
}

/** Which project it is in, by its square; the task above it, where there is one. */
function InProject({ id, name }: { id: ProjectId | string; name: string }) {
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === id)
  const isReading = !project && !projects.isSuccess && !projects.unread
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
      {project && <ProjectSquare project={project} />}
      {/* The square's room: it is as high as the line. */}
      {isReading && <span aria-hidden="true" className="size-5 shrink-0" />}
      <span title={name} className="truncate">
        {name}
      </span>
    </span>
  )
}

function Bit({ icon: Icon, children, cut }: { icon: IconComponent; children: string; cut?: true }) {
  return (
    <span
      title={cut ? children : undefined}
      className={`inline-flex items-center gap-1 ${cut ? 'min-w-0 shrink' : 'shrink-0'}`}
    >
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      <span className={cut ? 'truncate' : ''}>{children}</span>
    </span>
  )
}

/** The line under its name: where it is, how long, who wrote it, what they do. `inside` is the page's project. */
export function underLine(thing: Connection, inside: string | null): ReactNode {
  switch (thing.type) {
    case 'task': {
      if (thing.parentTitle === null && thing.projectId === inside) return null
      return <InProject id={thing.projectId} name={thing.parentTitle ?? thing.projectName} />
    }
    case 'meeting':
      return (
        <>
          {thing.projectId && thing.projectName && thing.projectId !== inside && (
            <InProject id={thing.projectId} name={thing.projectName} />
          )}
          <Bit icon={DurationIcon}>{lasted(thing.durationMinutes)}</Bit>
          {thing.rrule && <Bit icon={RepeatIcon}>{howOften(thing.rrule)}</Bit>}
          {thing.location && (
            <Bit icon={PlacesIcon} cut>
              {thing.location}
            </Bit>
          )}
        </>
      )
    case 'communication':
      return thing.projectId && thing.projectName && thing.projectId !== inside ? (
        <InProject id={thing.projectId} name={thing.projectName} />
      ) : null
    case 'reading':
      return thing.author ? (
        <span title={thing.author} className="truncate">
          {thing.author}
        </span>
      ) : null
    case 'person': {
      // Of an organisation's own people, the why has the job.
      if (thing.reasons.some((r) => r.how === 'field' && r.field === 'works-at')) return null
      const work = [thing.jobTitle, thing.org].filter(Boolean).join(' at ')
      return work ? (
        <span title={work} className="truncate">
          {work}
        </span>
      ) : null
    }
    default:
      return null
  }
}

/** The day and time of a meeting to come; the day of one that was. */
export function meetingDay(at: string, upcoming: boolean, { today, timeZone }: Clock): string {
  const start = new Date(at)
  const day = ymd(start, timeZone)
  const near = nearDay(day, today)
  if (near) return `${near} ${clockTime(start, timeZone)}`
  if (!upcoming) return shortDay(day, today)
  // The next one of that name is meant: a year is said only where it is further off than that.
  const said = weekdayDay(day, day < addDays(today, 300) ? day : today)
  return `${said} ${clockTime(start, timeZone)}`
}

/** Its one fact in the middle: how far a task is, when a meeting or a message was. */
export function middleFact(thing: Connection, clock: Clock): ReactNode {
  switch (thing.type) {
    case 'task':
      return thing.progress
        ? `${thing.progress.done} of ${thing.progress.total} done`
        : STATUS_LABEL[thing.status]
    case 'meeting':
      return <span className="font-mono">{meetingDay(thing.at, thing.upcoming, clock)}</span>
    case 'communication':
      return (
        <span className="font-mono">
          {shortDay(ymd(new Date(thing.occurredAt), clock.timeZone), clock.today)}
        </span>
      )
    case 'note':
      return (
        <span className="font-mono">
          {shortDay(ymd(new Date(thing.updatedAt), clock.timeZone), clock.today)}
        </span>
      )
    case 'project':
      return thing.archived ? 'Archived' : null
    default:
      return null
  }
}

const CHIP =
  'inline-flex h-5.5 max-w-full items-center gap-1 rounded-control px-2 text-meta font-medium whitespace-nowrap'

export function DueChip({ due }: { due: NonNullable<ReturnType<typeof dueOf>> }) {
  return (
    <span className={`shrink-0 ${CHIP} ${due.tone}`}>
      <FlagIcon size={12} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">Due </span>
      {due.text}
    </span>
  )
}

/** What stands at the end: a stage, a deadline, whose turn it is. */
export function endChips(thing: Connection, { today, timeZone }: Clock): ReactNode {
  if (thing.type === 'project' || thing.type === 'organisation')
    return thing.stage && <StageLabel name={thing.stage} quiet={false} />
  if (thing.type === 'task') {
    const due = dueOf(thing, today, timeZone)
    if (!thing.stage && !due) return null
    return (
      <>
        {thing.stage && <StageLabel name={thing.stage} quiet={false} />}
        {due && <DueChip due={due} />}
      </>
    )
  }
  if (thing.type !== 'communication') return null
  if (thing.awaiting) {
    const { followUpOn } = thing.awaiting
    return followUpOn !== null && followUpOn < today ? (
      <span className={`${CHIP} bg-stop-bg text-stop-t`}>
        <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
        Follow up was {shortDay(followUpOn, today)}
      </span>
    ) : (
      <span className={`${CHIP} bg-communication-bg text-communication-t`}>
        <AwaitingIcon size={12} aria-hidden="true" className="shrink-0" />
        Awaiting reply
      </span>
    )
  }
  return (
    thing.yourTurn && (
      <span className={`${CHIP} bg-hover text-ink`}>
        <ReplyIcon size={12} aria-hidden="true" className="shrink-0" />
        Your turn
      </span>
    )
  )
}

/** A task's deadline: red once missed, amber within the week, grey after and once it is over. */
export function dueOf(
  task: Pick<Extract<Connection, { type: 'task' }>, 'dueAt' | 'status'>,
  today: string,
  timeZone: string,
): { text: string; tone: string } | null {
  if (!task.dueAt) return null
  const day = ymd(new Date(task.dueAt), timeZone)
  const isOver = task.status === 'done' || task.status === 'cancelled'
  if (isOver || day > addDays(today, 7))
    return { text: shortDay(day, today), tone: 'bg-hover text-muted' }
  if (day < today) return { text: shortDay(day, today), tone: 'bg-stop-bg text-stop-t' }
  return {
    text:
      nearDay(day, today) ??
      (day <= addDays(today, 6) ? weekdayOf(day, true) : shortDay(day, today)),
    tone: 'bg-warn-bg text-warn-t',
  }
}
