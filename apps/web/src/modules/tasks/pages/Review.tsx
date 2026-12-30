import { UNDERLINE } from '../../../platform/ui/buttonStyles'
import type { ProjectId, ProjectResponse, ReviewResponse, TaskStatus } from '@ctws/contracts'
import { isUnread } from '../../../platform/http/gone'
import { longDay } from '../../../platform/time/dates'
import { BlockFailed } from '../../../platform/ui/Block'
import { usePhone } from '../../../platform/ui/phone'
import { addDays } from '@ctws/core/day'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  BackIcon,
  ByStageIcon,
  CollapseIcon,
  ExpandIcon,
  ForwardIcon,
  ReviewIcon,
} from '../../../platform/ui/icons'
import { StageLabel } from '../../../platform/ui/StageLabel'
import {
  ProjectLine,
  projectLinesQuery,
  ProjectSquare,
  useEveryProject,
  useProjects,
} from '../../../shell/projects'
import { useAccountToday } from '../../../shell/auth'
import { AmongContext, OpensBeside, ThingName } from '../../../shell/inspector'
import { PhoneHead } from '../../../shell/layout'
import { useAlsoThisWeek } from '../../../shell/review'
import { pushedQuery, reviewQuery } from '../api'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { Waiting } from '../../../platform/ui/Waiting'
import { useReviewWeek } from '../hooks/useReviewWeek'
import { cellLines, type CellLine } from '../logic/review'
import { BriefSection, BriefTask } from './review/BriefSection'
import { PushedBack } from './review/PushedBack'
import { Untouched } from './review/Untouched'
import { ReviewWeeks } from './ReviewWeeks'

/** Lines a cell shows before the rest fold into "N more". */
const PER_CELL = 5

const LANES = [
  { list: 'finished', label: 'Finished', status: 'done' },
  { list: 'started', label: 'Started', status: 'in_progress' },
  { list: 'dropped', label: 'Dropped', status: 'cancelled' },
] as const satisfies readonly { list: string; label: string; status: TaskStatus }[]

type ReviewProject = ReviewResponse['projects'][number]
/** A project's row, and what was said of it that week. */
type LaneProps = { project: ReviewProject; week: string; line: string | null | undefined }

const LANE_GRID = 'grid grid-cols-[168px_repeat(3,minmax(0,1fr))] gap-x-4 px-3.5'

/** "Week of October 12", or "Week of December 28, 2026" outside this year. */
const weekTitle = (monday: string, today: string) =>
  `Week of ${longDay(monday, today).replace(/^\w+, /, '')}`

/**
 * The weekly review: what each project finished, started and dropped in a week, read from the
 * change log; the leaves of one parent as one line; the projects with no movement together at the
 * end. Beside it, the stages that moved and what else the week held. The weeks to choose from are
 * in the sidebar.
 */
export function Review() {
  const [params] = useSearchParams()
  const phone = usePhone()
  // A phone has no sidebar: the weeks are a page of their own, "‹ Weeks" from the week.
  if (phone && params.get('list') === 'weeks') {
    // To the week it was opened from.
    const week = params.get('week')
    const to = week ? `/review?${new URLSearchParams({ week })}` : '/review'
    return (
      <>
        <PhoneHead title="Weeks" back={{ to, label: 'Review' }} />
        <ReviewWeeks />
      </>
    )
  }
  // The Done view is gone: its address is the review, as the retired pages' are.
  if (params.has('view')) return <Navigate to="/review" replace />
  return <Week />
}

/**
 * Whether nothing at all is known of the week: no project's task, and nothing in the brief beside
 * it. Not before all of that is read: "nothing happened" is said once it is sure.
 */
function useQuietWeek(data: ReviewResponse | undefined): boolean {
  const empty = data !== undefined && data.projects.length === 0 && data.stagesMoved.length === 0
  const range = data && { from: data.from, to: data.to }
  const also = useAlsoThisWeek(empty && range ? range : null)
  const pushed = useQuery({
    ...pushedQuery(range ?? { from: '', to: '' }),
    enabled: empty,
  })
  return empty && !!also.rows?.every(({ count }) => count === 0) && pushed.data?.length === 0
}

function Week() {
  const phone = usePhone()
  const [params] = useSearchParams()
  const { monday, thisMonday, show } = useReviewWeek()
  const review = useQuery(reviewQuery({ from: monday, to: addDays(monday, 6) }))
  const data = review.data
  const live = useProjects()
  const today = useAccountToday()
  const current = monday === thisMonday
  const weekSaid = current ? 'this week' : 'that week'
  const total = data?.projects.reduce((n, p) => n + p.finished.length, 0) ?? 0
  const lines = useQuery(projectLinesQuery(monday))
  /** The line written on it that week, null for none; undefined while that is not known. */
  const lineOf = (id: ProjectId) => lines.data && (lines.data[id] ?? null)
  const moved = new Set(data?.projects.map((p) => p.projectId))
  const quiet = useQuietWeek(data)
  const still = (live.data ?? []).filter((p) => !p.isInbox && !moved.has(p.id))

  return (
    <div className="flex flex-col gap-3.5">
      {phone && (
        <Link
          to={`?${new URLSearchParams({ ...Object.fromEntries(params), list: 'weeks' })}`}
          className="-ml-1 -mb-2 flex min-h-11 items-center gap-1 self-start text-prose text-task-t"
        >
          <BackIcon size={20} aria-hidden="true" />
          Weeks
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-3.5">
        {/* The arrows stay on either side of the week's name, however long it is. */}
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => show(addDays(monday, -7))}
            className={ICON_BUTTON}
          >
            <BackIcon size={16} aria-hidden="true" />
          </button>
          <h1 className="text-title text-ink">{weekTitle(monday, today)}</h1>
          <button
            type="button"
            aria-label="Next week"
            disabled={monday >= thisMonday}
            onClick={() => show(addDays(monday, 7))}
            className={`${ICON_BUTTON} disabled:opacity-30`}
          >
            <ForwardIcon size={16} aria-hidden="true" />
          </button>
        </div>
        {data && (
          <p data-review-total className="ml-auto flex items-center gap-2">
            <span className="text-hero text-ink tabular-nums">{total}</span>
            {/* Two lines beside the number, however short the words. */}
            <span className="flex w-[70px] flex-col text-ui text-muted">
              <span>finished</span>
              <span>{current ? 'so far' : weekSaid}</span>
            </span>
          </p>
        )}
      </div>

      {isUnread(review) && <BlockFailed what="review" onRetry={() => void review.refetch()} />}
      {review.isPending && <Waiting />}
      {/* Not offered to be written then: what is there would be written over unseen. */}
      {data && isUnread(lines) && (
        <BlockFailed phrase="the lines on your projects" onRetry={() => void lines.refetch()} />
      )}

      {data && phone && (
        <div className="flex flex-col gap-3">
          {data.projects.map((p) => (
            <PhoneLane key={p.projectId} project={p} week={monday} line={lineOf(p.projectId)} />
          ))}
          {quiet && <p className="px-1 text-ui text-muted">Nothing happened {weekSaid}</p>}
          <Brief
            stages={data.stagesMoved}
            range={{ from: data.from, to: data.to }}
            said={weekSaid}
          />
          {still.length > 0 && (
            <section
              aria-label="No movement"
              data-no-movement
              className="flex flex-col gap-2 rounded-phone border border-line bg-panel p-3.5"
            >
              <h2 className="text-ui font-medium text-muted">No movement</h2>
              <ul className="taps flex flex-col gap-2">
                {still.map((p) => (
                  <Still key={p.id} project={p} week={monday} line={lineOf(p.id)} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {data && !phone && (
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
          <section
            aria-label="By project"
            className="overflow-x-auto rounded-container border border-line bg-panel"
          >
            <div role="table" aria-label="By project" className="min-w-[640px]">
              <div role="row" className={`${LANE_GRID} h-8 items-center ${TABLE_HEAD}`}>
                <span role="columnheader">Project</span>
                {LANES.map(({ list, label, status }) => (
                  <span key={list} role="columnheader" className="flex items-center gap-1.5">
                    <StatusMark status={status} size={14} />
                    {label}
                    <span className="text-meta font-normal tabular-nums">
                      {data.projects.reduce((n, p) => n + p[list].length, 0)}
                    </span>
                  </span>
                ))}
              </div>
              {data.projects.map((p) => (
                <Lane key={p.projectId} project={p} week={monday} line={lineOf(p.projectId)} />
              ))}
              {quiet && (
                <div role="row">
                  <p role="cell" className="px-3.5 py-3 text-ui text-muted">
                    Nothing happened {weekSaid}
                  </p>
                </div>
              )}
              {still.length > 0 && (
                <div
                  role="row"
                  data-no-movement
                  className={`${LANE_GRID} items-center border-t border-line py-3 first:border-t-0`}
                >
                  <span role="rowheader" className="text-meta font-medium text-muted">
                    No movement
                  </span>
                  <div role="cell" aria-colspan={3} className="col-span-3">
                    <ul className="flex flex-wrap items-start gap-x-4 gap-y-2">
                      {still.map((p) => (
                        <Still key={p.id} project={p} week={monday} line={lineOf(p.id)} />
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          </section>
          <Brief
            stages={data.stagesMoved}
            range={{ from: data.from, to: data.to }}
            said={weekSaid}
          />
        </div>
      )}
    </div>
  )
}

/**
 * A project's week on a phone: a card, its square and name on top, then what was finished, started
 * and dropped, a section each and only where there is some, five rows a section.
 */
function PhoneLane({ project: p, week, line }: LaneProps) {
  const project = useEveryProject().data?.find((x) => x.id === p.projectId)
  const closed = new Set(p.closedParents.map((c) => c.id))
  return (
    <section
      aria-label={p.projectName}
      data-review-lane={p.projectName}
      className="flex flex-col gap-3 rounded-phone border border-line bg-panel p-3.5"
    >
      <div className="group taps flex flex-col">
        <h2 className="flex items-center gap-2 text-prose font-medium text-ink">
          {project && <ProjectSquare project={project} />}
          <ThingName
            type="project"
            id={p.projectId}
            title={p.projectName}
            className={`truncate ${UNDERLINE} max-lg:tap`}
          >
            {p.projectName}
          </ThingName>
        </h2>
        {line !== undefined && (
          <ProjectLine
            key={week}
            projectId={p.projectId}
            name={p.projectName}
            week={week}
            line={line}
          />
        )}
      </div>
      {LANES.filter(({ list }) => p[list].length > 0).map(({ list, label, status }) => (
        <div key={list} className="flex flex-col gap-1.5">
          <h3 className="flex items-center gap-1.5 text-ui font-medium text-muted">
            <StatusMark status={status} size={14} />
            {label}
            <span className="font-normal tabular-nums">{p[list].length}</span>
          </h3>
          <Cell
            lines={cellLines(p[list], closed)}
            status={status}
            projectId={p.projectId}
            label={list}
          />
        </div>
      ))}
    </section>
  )
}

/** A project that did not move: its square and name, and the line under it. */
function Still({
  project: p,
  week,
  line,
}: {
  project: ProjectResponse
  week: string
  line: string | null | undefined
}) {
  return (
    <li
      data-review-still={p.name}
      className="group flex max-w-72 flex-col gap-1 text-ui text-ink max-lg:max-w-none"
    >
      <span className="flex items-center gap-2">
        <ProjectSquare project={p} />
        <ThingName type="project" id={p.id}>
          {p.name}
        </ThingName>
      </span>
      {line !== undefined && (
        <ProjectLine key={week} projectId={p.id} name={p.name} week={week} line={line} />
      )}
    </li>
  )
}

/** One project's row: its square and name, then a cell for each of the three lists. */
function Lane({ project: p, week, line }: LaneProps) {
  const every = useEveryProject()
  const project = every.data?.find((x) => x.id === p.projectId)
  const closed = new Set(p.closedParents.map((c) => c.id))
  return (
    <div
      role="row"
      data-review-lane={p.projectName}
      className={`group ${LANE_GRID} border-t border-line py-3 first:border-t-0`}
    >
      <div role="rowheader" className="flex min-w-0 flex-col gap-1.5 self-start">
        <span className="flex items-center gap-2 text-ui font-medium text-ink">
          {project && <ProjectSquare project={project} />}
          <ThingName
            type="project"
            id={p.projectId}
            title={p.projectName}
            className={`truncate ${UNDERLINE} max-lg:tap`}
          >
            {p.projectName}
          </ThingName>
        </span>
        {line !== undefined && (
          <ProjectLine
            key={week}
            projectId={p.projectId}
            name={p.projectName}
            week={week}
            line={line}
          />
        )}
      </div>
      {LANES.map(({ list, status }) => (
        <div key={list} role="cell" className="min-w-0">
          <Cell
            lines={cellLines(p[list], closed)}
            status={status}
            projectId={p.projectId}
            label={list}
          />
        </div>
      ))}
    </div>
  )
}

function Cell({
  lines,
  status,
  projectId,
  label,
}: {
  lines: CellLine[]
  status: TaskStatus
  projectId: ProjectId
  label: string
}) {
  const [all, setAll] = useState(false)
  const shown = all ? lines : lines.slice(0, PER_CELL)
  return (
    <AmongContext.Provider
      value={shown
        .flatMap((line) => (line.kind === 'task' ? [line.task] : line.tasks))
        .map((t) => ({ type: 'task', id: t.id }))}
    >
      <ul data-review-cell={label} className="flex min-w-0 flex-col gap-1 max-lg:gap-0">
        {shown.map((line) =>
          line.kind === 'task' ? (
            <li key={line.task.id}>
              <Item
                id={line.task.id}
                title={line.task.title}
                status={status}
                projectId={projectId}
              />
            </li>
          ) : (
            <Parent key={line.parent.id} line={line} status={status} projectId={projectId} />
          ),
        )}
        {lines.length > shown.length && (
          <li>
            <button
              type="button"
              onClick={() => setAll(true)}
              className="pl-6 text-meta text-muted hover:text-ink max-lg:min-h-11 max-lg:w-full max-lg:text-left"
            >
              {`${lines.length - shown.length} more`}
            </button>
          </li>
        )}
      </ul>
    </AmongContext.Provider>
  )
}

/** A task as the review tells it: its mark, its name to open it; a dropped one struck through. */
function Item({
  id,
  title,
  status,
  projectId,
}: {
  id: string
  title: string
  status: TaskStatus
  projectId: ProjectId
}) {
  const dropped = status === 'cancelled'
  return (
    <span className="grid min-h-6 grid-cols-[16px_minmax(0,1fr)] items-start gap-x-2 max-lg:items-center">
      <span className="flex h-5 items-center">
        <StatusMark status={status} size={14} />
      </span>
      {/* In the inspector, the review staying put. */}
      <OpensBeside
        thing={{ type: 'task', id }}
        to={`/projects/${projectId}?task=${id}`}
        className={`text-left text-ui hover:underline max-lg:flex max-lg:min-h-11 max-lg:items-center ${dropped ? 'text-muted line-through' : 'text-ink'}`}
      >
        {title}
      </OpensBeside>
    </span>
  )
}

/** The leaves of one parent as one line, its name and how many; opened, the leaves under it. */
function Parent({
  line,
  status,
  projectId,
}: {
  line: Extract<CellLine, { kind: 'parent' }>
  status: TaskStatus
  projectId: ProjectId
}) {
  const [open, setOpen] = useState(false)
  const Toggle = open ? ExpandIcon : CollapseIcon
  return (
    <li className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid min-h-6 grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-x-2 text-left max-lg:min-h-11 max-lg:items-center"
      >
        <span className="flex h-5 items-center text-muted">
          <Toggle size={14} aria-hidden="true" />
        </span>
        <span className="text-ui font-medium text-ink">{line.parent.title}</span>
        <span
          className={`inline-flex h-5 items-center rounded-small px-2 text-meta font-medium tabular-nums ${
            status === 'cancelled' ? 'bg-hover text-muted' : 'bg-go-bg text-go-t'
          }`}
        >
          {line.tasks.length}
        </span>
      </button>
      {open && (
        <ul className="flex flex-col gap-1 pl-6 max-lg:gap-0">
          {line.tasks.map((t) => (
            <li key={t.id}>
              <Item id={t.id} title={t.title} status={status} projectId={projectId} />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * The panel beside the table, one block in four parts: the stages that moved, the deadlines pushed
 * back, the untouched backlog, and the counts of the rest.
 */
function Brief({
  stages,
  range,
  said,
}: {
  stages: ReviewResponse['stagesMoved']
  range: { from: string; to: string }
  /** The week in a sentence: "this week", "that week". */
  said: string
}) {
  const also = useAlsoThisWeek(range)
  const phone = usePhone()
  return (
    <aside
      aria-label={`${said === 'this week' ? 'This' : 'That'} week in brief`}
      className="flex flex-col overflow-hidden rounded-container border border-line bg-panel max-lg:rounded-phone"
    >
      {/* On a phone, not drawn when none moved; the desk keeps its 0. */}
      {(stages.length > 0 || !phone) && (
        <BriefSection
          icon={ByStageIcon}
          title="Stages moved"
          count={stages.length}
          tasks={stages.map((s) => ({ id: s.taskId }))}
        >
          {stages.map((s) => (
            <BriefTask
              key={`${s.taskId}:${s.at}`}
              id={s.taskId}
              title={s.title}
              projectId={s.projectId}
            >
              <StageLabel name={s.to} quiet={false} />
            </BriefTask>
          ))}
        </BriefSection>
      )}
      <PushedBack range={range} />
      <Untouched />
      <BriefSection
        icon={ReviewIcon}
        title={`Also ${said}`}
        failed={also.isError ? { said: 'Couldn’t count them', retry: also.retry } : null}
      >
        {also.rows?.map(({ key, label, icon: Icon, count }) => (
          <li
            key={key}
            data-also={key}
            className="grid min-h-8 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2.5 px-3.5 text-ui text-ink"
          >
            <Icon size={16} aria-hidden="true" className="text-muted" />
            {label}
            <span className="tabular-nums">{count}</span>
          </li>
        ))}
      </BriefSection>
    </aside>
  )
}
