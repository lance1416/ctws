import type { ProjectId, TaskId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { CollapseIcon, FlagIcon, NewIcon } from '../../../platform/ui/icons'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { useShowInInspector } from '../../../shell/inspector'
import { useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { projectTasksQuery } from '../api'
import { useTaskActions } from '../hooks/useTaskActions'
import { isFinished, toggleDoneTarget } from '../logic/status'
import { blockLength, flatten } from '../logic/tree/flatten'
import { leafCounts } from '../logic/tree/leafCounts'
import { treeDue } from '../logic/tree/treeDue'
import { EditStages } from './board/EditStages'
import { PlannedDay } from './PlannedDay'
import { ProgressSquare } from './ProgressSquare'
import { RULE } from './TaskRow'
import { useLinkedTaskInSheet } from './tree/useTreeParams'
import { useTreeVisibility, type DoneGroup } from './tree/useTreeVisibility'

/** Each level in, as far as the fourth; deeper rows say so with "…" before the name. */
const LEVEL_PX = 16
const DEEPEST = 4

const DUE_TONE: Record<string, string> = {
  late: 'bg-stop-bg text-stop-t',
  quiet: 'bg-hover text-muted',
  waiting: 'bg-hover text-muted',
}

/**
 * A project's tree on a phone: no board and no dragging. What the desk's columns say (its stage,
 * its days, "1/4") goes as tags on a second line. The circle finishes a leaf; its name opens it
 * in the sheet.
 */
export function PhoneProjectTree({ projectId }: { projectId: ProjectId }) {
  const tasks = useQuery(projectTasksQuery(projectId))
  const all = tasks.data?.tasks ?? []
  const shown = useTreeVisibility(projectId, all)
  useLinkedTaskInSheet()
  const actions = useTaskActions()
  const inspect = useShowInInspector()
  const timeZone = useTimeZone()
  const today = ymd(useNow(), timeZone)
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'task')
  if (isUnread(tasks)) return <BlockFailed what="tasks" onRetry={() => void tasks.refetch()} />
  if (tasks.isPending) return <SkeletonRows rows={4} />
  const byId = new Map(all.map((t) => [t.id, t]))
  const counts = leafCounts(all)
  const stages = new Map((tasks.data?.stages ?? []).map((s) => [s.id, s]))
  const rows = flatten(shown.visible, new Set<TaskId>(), all)
  // Each group's "3 done" after the last row it would show among, as on the desk: at the end of its
  // parent's block, the project's own at the end of the list.
  const doneAfter = new Map<number, { group: DoneGroup; depth: number }[]>()
  const sayDone = (at: number, group: DoneGroup, depth: number) => {
    const counts = shown.closed.get(group)
    if (!counts || (shown.isOpen(group) ? counts.all : counts.hidden) === 0) return
    doneAfter.set(
      at,
      [...(doneAfter.get(at) ?? []), { group, depth }].sort((a, b) => b.depth - a.depth),
    )
  }
  rows.forEach((row, i) => {
    if (row.hasChildren) sayDone(i + blockLength(rows, i), row.id, row.depth + 1)
  })
  sayDone(rows.length, 'top', 1)
  const doneRows = (at: number) =>
    (doneAfter.get(at) ?? []).map(({ group, depth }) => {
      const open = shown.isOpen(group)
      return (
        <li
          key={`done:${group}`}
          data-done-group={group}
          style={{ paddingLeft: 48 + (Math.min(depth, DEEPEST) - 1) * LEVEL_PX }}
        >
          <button
            type="button"
            onClick={() => shown.toggle(group)}
            aria-pressed={open}
            // The app's word about the rows: in italics, with a fold to open, as on the desk.
            className="flex min-h-11 min-w-11 items-center gap-1 text-ui text-muted italic"
          >
            <CollapseIcon
              size={12}
              aria-hidden="true"
              className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
            />
            {open ? 'Hide done' : `${shown.closed.get(group)!.hidden} done`}
          </button>
        </li>
      )
    })
  return (
    <div className="flex flex-col gap-2">
      <ul
        aria-label="Tasks"
        data-task-tree
        className="overflow-hidden rounded-phone border border-line bg-panel"
      >
        {rows.length === 0 && doneRows(0)}
        {rows.map((row, i) => {
          const t = byId.get(row.id)!
          const children = counts.get(row.id)
          const stage = t.stageId ? stages.get(t.stageId) : undefined
          const due = treeDue({ dueAt: t.dueAt, status: t.status, waiting: false }, today, timeZone)
          const deeper = row.depth > DEEPEST
          const done = isFinished(t.status)
          const planned = !children && !done ? t.scheduledOn : null
          return [
            <li
              key={row.id}
              data-phone-tree-row={row.id}
              style={{ paddingLeft: 4 + (Math.min(row.depth, DEEPEST) - 1) * LEVEL_PX }}
              // A parent heads its group, on the band between two lines.
              className={`flex min-h-14 items-center gap-1 pr-3.5 ${
                children ? `bg-band ${i === 0 ? RULE.under : RULE.both}` : ''
              }`}
            >
              {children ? (
                <span className="grid size-11 shrink-0 place-items-center">
                  <ProgressSquare status={t.status} children={children} size={20} />
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    // Finished here, it stays where it was to be undone, as on a desk; undone, it
                    // is what it was before.
                    if (!done) shown.keep([t.id])
                    actions.setStatus(t.id, toggleDoneTarget(t.status))
                  }}
                  aria-label={done ? `Not done “${t.title}”` : `Done “${t.title}”`}
                  className="grid size-11 shrink-0 place-items-center"
                >
                  <StatusMark status={t.status} size={20} />
                </button>
              )}
              <button
                type="button"
                // The row's focus carrier, as the desk tree's handle is.
                data-handle-id={t.id}
                onClick={() => inspect({ type: 'task', id: t.id })}
                className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 self-stretch py-2 text-left"
              >
                <span
                  data-row-title
                  className={`truncate ${children ? 'text-row-head' : 'text-row'} ${done ? 'text-muted' : 'text-ink'}`}
                >
                  {deeper && <span className="text-muted">… </span>}
                  {t.title}
                </span>
                {(stage || planned || due || children) && (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {stage && <StageLabel name={stage.name} quiet={stage.collapsed} />}
                    {planned && <PlannedDay day={planned} today={today} />}
                    {due && (
                      <span
                        data-row-due
                        className={`inline-flex h-5.5 items-center gap-1 rounded-control px-2 text-meta font-medium ${
                          DUE_TONE[due.tone] ?? 'bg-warn-bg text-warn-t'
                        }`}
                      >
                        <FlagIcon size={12} aria-hidden="true" />
                        {due.text}
                      </span>
                    )}
                    {children && (
                      <span className="text-meta text-muted tabular-nums">
                        {children.done}/{children.counted}
                      </span>
                    )}
                  </span>
                )}
              </button>
            </li>,
            ...doneRows(i + 1),
          ]
        })}
        {creator && (
          <li>
            <button
              type="button"
              data-tree-new-task
              onClick={() => openNew(creator)}
              className="flex min-h-12 w-full items-center gap-3 px-4 text-row text-muted"
            >
              <NewIcon size={18} aria-hidden="true" />
              New task
            </button>
          </li>
        )}
      </ul>
    </div>
  )
}

/** Edit stages on a phone: the board's editor, which draws its own panel. */
export function EditStagesSheet({
  projectId,
  onClose,
}: {
  projectId: ProjectId
  onClose: () => void
}) {
  const project = useEveryProject().data?.find((p) => p.id === projectId)
  const stages = useQuery(projectTasksQuery(projectId)).data?.stages
  return project && stages ? (
    <EditStages project={project} stages={stages} onClose={onClose} />
  ) : null
}
