import type { ChildCounts, ProjectId, TaskId, TaskResponse } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { DUE_CHIP } from '../../../platform/time/dueTone'
import { isFirstRead, isUnread } from '../../../platform/http/gone'
import { space } from '../../../platform/http/space'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { CollapseIcon, FlagIcon, NewIcon } from '../../../platform/ui/icons'
import { useHoldsBelow } from '../../../platform/ui/InOrder'
import { giveBack } from '../../../platform/ui/opener'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { useShowInInspector } from '../../../shell/inspector'
import { useEveryProject, useProjects } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { projectTasksQuery } from '../api'
import { useTaskActions } from '../hooks/useTaskActions'
import { type Waiting, waitingOn } from '../logic/blockedLabel'
import { isFinished, toggleDoneTarget } from '../logic/status'
import { blockLength, flatten, rowsAfter } from '../logic/tree/flatten'
import { leafCounts } from '../logic/tree/leafCounts'
import { treeDue } from '../logic/tree/treeDue'
import { EditStages } from './board/EditStages'
import { DeleteFromRow } from './DeleteTaskQuestion'
import { InboxPhoneRow } from './InboxRow'
import { InboxEmpty, pageHeading } from './TaskTree'
import { MoveTask } from './MoveTask'
import { PlannedDay } from './PlannedDay'
import { ProgressSquare } from './ProgressSquare'
import { RepeatMark } from './RepeatEditor'
import { WaitingOn } from './DueLabel'
import { RULE } from './TaskRow'
import { NewTag, PersonTag } from './TaskPerson'
import { TaskRowMore } from './TaskRowMore'
import { TreeRowMore } from './TreeRowMore'
import { treeMoves } from './tree/useTreeKeys'
import { useTreeMove } from './tree/useTreeMove'
import { useLinkedTaskInSheet, useTaskParam } from './tree/useTreeParams'
import { foldedWords, hideWords, useTreeVisibility, type DoneGroup } from './tree/useTreeVisibility'

const NONE = new Set<TaskId>()

/** Each level in, as far as the fourth; deeper rows say so with "…" before the name. */
const LEVEL_PX = 16
const DEEPEST = 4

/**
 * A project's tree on a phone: no board and no dragging, which each row's "…" does. What the desk's columns say (its stage,
 * its days, "1/4") goes as tags on a second line. The circle finishes a leaf; its name opens it
 * in the sheet. `among` other projects' trees it is its rows alone.
 */
export function PhoneProjectTree({
  projectId,
  among = false,
}: {
  projectId: ProjectId
  among?: boolean
}) {
  const tasks = useQuery(projectTasksQuery(projectId))
  useHoldsBelow(isFirstRead(tasks))
  const all = tasks.data?.tasks ?? []
  const shown = useTreeVisibility(projectId, all)
  useLinkedTaskInSheet()
  const actions = useTaskActions()
  const inspect = useShowInInspector()
  const today = useAccountToday()
  const [moving, setMoving] = useState<TaskResponse | null>(null)
  const [deleting, setDeleting] = useState<TaskResponse | null>(null)
  const decides = useProjects().data?.find((p) => p.id === projectId)?.isInbox === true && !among
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const { run } = useTreeMove({
    projectId,
    rows: () => flatten(shown.visible, NONE, all),
    childless: () => new Set(all.filter((t) => t.repeat).map((t) => t.id)),
    // Nothing is folded here.
    folds: { collapsed: NONE, fold: () => {}, unfold: () => {} },
    onError: setError,
  })
  /** From the rows as they are now: a second move may be pressed before the first is drawn. */
  const move = (id: TaskId, way: 'up' | 'down') => {
    const now = qc.getQueryData(projectTasksQuery(projectId).queryKey)?.tasks ?? all
    treeMoves(flatten(shown.visibleOf(now), NONE, now), id, run)?.[way]?.()
  }
  /** Where the focus goes once a row is deleted: the next line's name, or the one before. */
  const after = useRef<readonly TaskId[]>([])
  const list = useRef<HTMLUListElement>(null)
  const askDelete = (t: TaskResponse) => {
    after.current = rowsAfter(flatten(shown.visible, NONE, all), t.id)
    setDeleting(t)
  }
  const goOn = () =>
    // Once the sheet has closed, and handed back a focus that is no longer there.
    setTimeout(() => {
      const next = after.current
        .map((id) => list.current?.querySelector<HTMLElement>(`[data-handle-id="${id}"]`))
        .find((el) => el != null)
      giveBack(next ?? pageHeading())
    })
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'task')
  if (isUnread(tasks)) return <BlockFailed what="tasks" onRetry={() => void tasks.refetch()} />
  if (tasks.isPending) return among ? null : <SkeletonRows rows={4} />
  const byId = new Map(all.map((t) => [t.id, t]))
  const stageOf = (t: TaskResponse) => {
    const stage = t.stageId ? stages.get(t.stageId) : undefined
    return stage && { name: stage.name, quiet: stage.collapsed }
  }
  const waitingFor = (t: TaskResponse) =>
    isFinished(t.status) ? null : waitingOn(tasks.data?.blockers[t.id])
  const counts = leafCounts(all)
  const stages = new Map((tasks.data?.stages ?? []).map((s) => [s.id, s]))
  const rows = flatten(shown.visible, NONE, all)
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
  // The inbox's rows draw their own line under them.
  const ruled = !decides && !among
  const doneRows = (at: number) =>
    (doneAfter.get(at) ?? []).map(({ group, depth }) => {
      const open = shown.isOpen(group)
      return (
        <li
          key={`done:${group}`}
          data-done-group={group}
          className={ruled && rows.length > 0 ? RULE.over : ''}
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
            {(open ? hideWords : foldedWords)(shown.closed.get(group)!)}
          </button>
        </li>
      )
    })
  return (
    <div className="flex flex-col gap-2">
      {error && (
        <p role="alert" className="text-ui text-stop-t">
          {error}
        </p>
      )}
      <ul
        ref={list}
        aria-label="Tasks"
        data-task-tree
        className={among ? undefined : 'overflow-hidden rounded-phone border border-line bg-panel'}
      >
        {decides && rows.length === 0 && (
          <li>
            <InboxEmpty />
          </li>
        )}
        {rows.length === 0 && doneRows(0)}
        {/* One flat list, so a row that moves is the same row, and keeps the focus. */}
        {rows.flatMap((row, i) => {
          const t = byId.get(row.id)!
          const onDone = () => {
            // Finished here, it stays where it was to be undone, as on a desk; undone, it is
            // what it was before.
            if (!isFinished(t.status)) shown.keep([t.id])
            actions.setStatus(t.id, toggleDoneTarget(t.status))
          }
          const onOpen = () => inspect({ type: 'task', id: t.id })
          const moves = treeMoves(rows, row.id, run)
          return [
            decides ? (
              <InboxPhoneRow
                key={row.id}
                task={t}
                counts={counts.get(row.id)}
                waiting={waitingFor(t)}
                indent={(Math.min(row.depth, DEEPEST) - 1) * LEVEL_PX}
                today={today}
                onDone={onDone}
                onOpen={onOpen}
                onMove={() => setMoving(t)}
                onDelete={() => askDelete(t)}
                menu={({ onDue, ...held }) => (
                  <TaskRowMore
                    task={t}
                    assign={actions.assign}
                    onOpen={onOpen}
                    onStatus={
                      row.hasChildren
                        ? undefined
                        : (to) => {
                            if (isFinished(to)) shown.keep([t.id])
                            actions.setStatus(t.id, to)
                          }
                    }
                    onDue={onDue}
                    onMove={() => setMoving(t)}
                    onDelete={() => askDelete(t)}
                    held={held}
                  />
                )}
              />
            ) : (
              <PhoneTaskRow
                key={row.id}
                task={t}
                depth={row.depth}
                counts={counts.get(row.id)}
                first={i === 0}
                stage={stageOf(t)}
                waiting={waitingFor(t)}
                today={today}
                onDone={onDone}
                onOpen={onOpen}
                more={
                  <TreeRowMore
                    task={t}
                    isParent={row.hasChildren}
                    today={today}
                    moves={
                      moves && {
                        up: moves.up && (() => move(row.id, 'up')),
                        down: moves.down && (() => move(row.id, 'down')),
                      }
                    }
                    onOpen={onOpen}
                    onMove={() => setMoving(t)}
                    onDelete={() => askDelete(t)}
                  />
                }
              />
            ),
            ...doneRows(i + 1),
          ]
        })}
        {creator && !among && (
          <li className={ruled && (rows.length > 0 || doneAfter.size > 0) ? RULE.over : ''}>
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
      {deleting && (
        <DeleteFromRow task={deleting} onClose={() => setDeleting(null)} onDeleted={goOn} />
      )}
      {moving && (
        <MoveTask
          task={moving}
          height={rows.find((r) => r.id === moving.id)?.subtreeHeight ?? 1}
          onClose={() => setMoving(null)}
        />
      )}
    </div>
  )
}

/**
 * A task on a phone: its circle or its square, its name over its tags, and a "…" where the list has
 * them. `under` is what it is part of, on a list out of its tree.
 */
export function PhoneTaskRow({
  task: t,
  depth = 1,
  counts,
  first,
  stage,
  under,
  waiting,
  today,
  onDone,
  onOpen,
  more,
}: {
  task: TaskResponse
  depth?: number
  /** A parent's leaves; a leaf has none. */
  counts: ChildCounts | undefined
  /** The first of its list: no line above it. */
  first: boolean
  stage: { name: string; quiet: boolean } | undefined
  under?: ReactNode
  /** What it waits on. */
  waiting: Waiting | null
  today: string
  onDone: () => void
  onOpen: () => void
  more?: ReactNode
}) {
  const due = treeDue({ dueAt: t.dueAt, status: t.status }, today, useTimeZone())
  const done = isFinished(t.status)
  const planned = !counts && !done ? t.scheduledOn : null
  return (
    <li
      data-phone-tree-row={t.id}
      style={{ paddingLeft: 4 + (Math.min(depth, DEEPEST) - 1) * LEVEL_PX }}
      // A parent heads its group, on the band between two lines.
      className={`flex min-h-14 items-center gap-1 ${more ? 'pr-1' : 'pr-3.5'} ${
        counts ? 'bg-band' : ''
      } ${
        // Among other projects' tasks a line parts every two; else only a parent has its two.
        more ? (first ? '' : RULE.over) : counts ? (first ? RULE.under : RULE.both) : ''
      }`}
    >
      {counts ? (
        <span className="grid size-11 shrink-0 place-items-center">
          <ProgressSquare status={t.status} children={counts} size={20} />
        </span>
      ) : (
        <button
          type="button"
          onClick={onDone}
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
        onClick={onOpen}
        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 self-stretch py-2 text-left"
      >
        <span className="flex items-center gap-1.5">
          <span
            data-row-title
            className={`line-clamp-2 min-w-0 wrap-anywhere ${counts ? 'text-row-head' : 'text-row'} ${done ? 'text-muted' : 'text-ink'}`}
          >
            {depth > DEEPEST && <span className="text-muted">… </span>}
            <NewTag task={t} />
            {t.title}
          </span>
          {t.repeat && <RepeatMark repeat={t.repeat} today={today} />}
        </span>
        {under}
        {waiting && <WaitingOn on={waiting} />}
        {(stage || planned || due || counts || space.team) && (
          <span className="flex flex-wrap items-center gap-1.5">
            {stage && <StageLabel name={stage.name} quiet={stage.quiet} />}
            {planned && <PlannedDay day={planned} today={today} />}
            {due && (
              <span
                data-row-due
                className={`inline-flex h-5.5 items-center gap-1 rounded-control px-2 text-meta font-medium ${
                  DUE_CHIP[due.tone]
                }`}
              >
                <FlagIcon size={12} aria-hidden="true" />
                {due.text}
              </span>
            )}
            {counts && (
              <span className="text-meta text-muted tabular-nums">
                {counts.done}/{counts.counted}
              </span>
            )}
            <PersonTag person={t.assignee} />
          </span>
        )}
      </button>
      {more}
    </li>
  )
}

/** Edit stages from the project's "…": the board's editor, in the place of an open task. */
export function EditStagesSheet({
  projectId,
  onClose,
}: {
  projectId: ProjectId
  onClose: () => void
}) {
  const project = useEveryProject().data?.find((p) => p.id === projectId)
  const stages = useQuery(projectTasksQuery(projectId)).data?.stages
  const { openId, setOpenId } = useTaskParam()
  const was = useRef(openId)
  useEffect(() => {
    if (openId === null) was.current = null
    else if (openId === was.current) setOpenId(null)
    else onClose()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- about the task opening or closing.
  }, [openId])
  return project && stages ? (
    <EditStages project={project} stages={stages} onClose={onClose} />
  ) : null
}
