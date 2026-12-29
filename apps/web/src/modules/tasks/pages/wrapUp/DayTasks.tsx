import type { DayResponse } from '@ctws/contracts'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { Block, BlockFailed, SkeletonRows } from '../../../../platform/ui/Block'
import {
  CollapseIcon,
  DroppedIcon,
  ExpandIcon,
  MarkDoneIcon,
  MovedOnIcon,
} from '../../../../platform/ui/icons'
import { cellLines, type CellLine } from '../../logic/review'
import { movesOf } from '../../logic/wrapUp'
import { DAY_ROWS, DayRow, ProjectOf, type OpensTask } from './DayRow'

type DayProject = DayResponse['projects'][number]
const FINISHED = { icon: MarkDoneIcon, tint: 'bg-go-bg text-go-t' }

/** What the day finished, by project, the leaves of one parent as one line. */
export function Finished({
  day,
  opens,
}: {
  day: Pick<UseQueryResult<DayResponse>, 'data' | 'isError' | 'refetch'>
  opens: OpensTask
}) {
  const count = day.data?.projects.reduce((n, p) => n + p.finished.length, 0)
  if (count === 0) return null
  return (
    <Block badge={FINISHED} title="Finished" count={count} className="max-lg:rounded-phone">
      {day.data ? (
        <div className="flex flex-col max-lg:divide-y max-lg:divide-line">
          {day.data.projects
            .filter((p) => p.finished.length > 0)
            .map((p) => (
              <FinishedIn key={p.projectId} project={p} opens={opens} />
            ))}
        </div>
      ) : day.isError ? (
        <BlockFailed phrase="what was finished" onRetry={() => void day.refetch()} />
      ) : (
        <SkeletonRows />
      )}
    </Block>
  )
}

function FinishedIn({ project: p, opens }: { project: DayProject; opens: OpensTask }) {
  const lines = cellLines(p.finished, new Set(p.closedParents.map((c) => c.id)))
  const under = <ProjectOf id={p.projectId} named />
  return (
    <section aria-label={p.projectName}>
      {/* On a phone each row says its project itself. */}
      <h3 className="flex items-center px-3.5 pt-3 pb-0.5 text-head text-ink max-lg:hidden">
        <ProjectOf id={p.projectId} named opens />
      </h3>
      <ul className={DAY_ROWS}>
        {lines.map((line) =>
          line.kind === 'task' ? (
            <DayRow
              key={line.task.id}
              id={line.task.id}
              title={line.task.title}
              status="done"
              opens={opens}
              under={under}
            />
          ) : (
            <Under key={line.parent.id} line={line} opens={opens} project={p} />
          ),
        )}
      </ul>
    </section>
  )
}

/** The leaves of one parent as its name and how many; opened, the leaves under it. */
function Under({
  line,
  opens,
  project,
}: {
  line: Extract<CellLine, { kind: 'parent' }>
  opens: OpensTask
  project: DayProject
}) {
  const [open, setOpen] = useState(false)
  const Toggle = open ? ExpandIcon : CollapseIcon
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 px-3.5 py-1 text-left hover:bg-hover"
      >
        <span className="grid w-4 shrink-0 place-items-center text-muted">
          <Toggle size={14} aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span title={line.parent.title} className="truncate text-head text-ink">
              {line.parent.title}
            </span>
            <span className="inline-flex h-5 shrink-0 items-center rounded-small bg-go-bg px-2 text-meta font-medium text-go-t tabular-nums lg:ml-auto">
              {line.tasks.length}
            </span>
          </span>
          <span className="flex min-w-0 text-meta text-muted lg:hidden">
            <ProjectOf id={project.projectId} named />
          </span>
        </span>
      </button>
      {open && (
        <ul className={`${DAY_ROWS} border-t border-line`}>
          {line.tasks.map((t) => (
            <DayRow key={t.id} id={t.id} title={t.title} status="done" opens={opens} inset />
          ))}
        </ul>
      )}
    </li>
  )
}

/** What changed status or stage that day and is still open, with what it changed from. */
export function Moved({ tasks, opens }: { tasks: DayResponse['moved']; opens: OpensTask }) {
  return (
    <Block
      badge={{ icon: MovedOnIcon, tint: 'bg-task-bg text-task-t' }}
      title="Moved"
      count={tasks.length}
      className="max-lg:rounded-phone"
    >
      <ul className={DAY_ROWS}>
        {tasks.map((t) => {
          const moves = (
            <span className="flex max-w-60 shrink-0 flex-col text-meta text-muted max-lg:max-w-48 lg:items-end">
              {movesOf(t).map((m) => (
                <span key={m} title={m} className="max-w-full truncate">
                  {m}
                </span>
              ))}
            </span>
          )
          return (
            <DayRow
              key={t.id}
              id={t.id}
              title={t.title}
              status={t.status}
              opens={opens}
              under={
                <span className="flex min-w-0 items-center gap-3">
                  <ProjectOf id={t.projectId} named />
                  {moves}
                </span>
              }
              trailing={
                <span className="flex items-center gap-2.5">
                  {moves}
                  <ProjectOf id={t.projectId} />
                </span>
              }
            />
          )
        })}
      </ul>
    </Block>
  )
}

/** What was dropped that day, struck through. */
export function Dropped({ tasks, opens }: { tasks: DayResponse['dropped']; opens: OpensTask }) {
  return (
    <Block
      badge={{ icon: DroppedIcon, tint: 'bg-stop-bg text-stop-t' }}
      title="Dropped"
      count={tasks.length}
      className="max-lg:rounded-phone"
    >
      <ul className={DAY_ROWS}>
        {tasks.map((t) => (
          <DayRow
            key={t.id}
            id={t.id}
            title={t.title}
            status="cancelled"
            opens={opens}
            under={<ProjectOf id={t.projectId} named />}
            trailing={<ProjectOf id={t.projectId} />}
          />
        ))}
      </ul>
    </Block>
  )
}

/** One line in place of all three. */
export function NothingDone({ isToday }: { isToday: boolean }) {
  return (
    <p className="rounded-container border border-line bg-panel px-3.5 py-3 text-ui text-muted max-lg:rounded-phone">
      {isToday ? 'Nothing finished or moved today.' : 'Nothing finished or moved that day.'}
    </p>
  )
}
