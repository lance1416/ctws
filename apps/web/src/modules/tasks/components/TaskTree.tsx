import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import {
  idFrom,
  taskId,
  type ProjectId,
  type StageId,
  type TaskId,
  type TaskResponse,
} from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { byRank } from '@ctws/core/rank'
import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react'
import { isFirstRead, isUnread } from '../../../platform/http/gone'
import { space } from '../../../platform/http/space'
import { isTypingTarget } from '../../../platform/keyboard/keys'
import { useDocumentKeys } from '../../../platform/keyboard/keyTable'
import { useDelayed } from '../../../platform/time/useDelayed'
import { BlockFailed } from '../../../platform/ui/Block'
import { dragAnnouncements, type DragPlace } from '../../../platform/ui/dragWords'
import type { GripAct } from '../../../platform/ui/GripMenu'
import { CollapseIcon } from '../../../platform/ui/icons'
import { useHoldsBelow } from '../../../platform/ui/InOrder'
import { useAccountToday } from '../../../shell/auth'
import { useCloseIfOpen } from '../../../shell/inspector'
import { useProjects } from '../../../shell/projects'
import { projectTasksQuery } from '../api'
import { useTaskActions } from '../hooks/useTaskActions'
import { SELECTION_KEYS } from '../logic/keys'
import { isFinished, REOPEN, type StatusMove } from '../logic/status'
import { blockLength, flatten, rowsAfter, type FlatRow } from '../logic/tree/flatten'
import { leafCounts } from '../logic/tree/leafCounts'
import { applyMove } from '../logic/tree/applyMove'
import { planDrop } from '../logic/tree/drop'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { DeleteFromRow } from './DeleteTaskQuestion'
import { InboxHead } from './InboxRow'
import { NewTaskInput } from './NewTaskInput'
import { SelectionBar } from './SelectionBar'
import { MoveTask } from './MoveTask'
import { TaskDetail } from './TaskDetail'
import { TaskRow } from './TaskRow'
import { TaskRowMore } from './TaskRowMore'
import { TreeRowMore } from './TreeRowMore'
import { MORE_ROOM, TREE_BOX, titleStart, treeCol, treeRow } from './TaskRowParts'
import { useRowPane, useRowRefs } from './useRowPane'
import { DERIVED_STATUS, useBulkSelection } from './tree/useBulkSelection'
import { useCollapsed } from './tree/useCollapsed'
import { useInlineAdd } from './tree/useInlineAdd'
import { useRowMenu } from './tree/useRowMenu'
import { treeMoves, useTreeKeys } from './tree/useTreeKeys'
import { dragSlot, REFUSED, useTreeMove } from './tree/useTreeMove'
import { isTaskInAddress, useOwnTask, useTreeParams } from './tree/useTreeParams'
import { foldedWords, hideWords, useTreeVisibility, type DoneGroup } from './tree/useTreeVisibility'
import { useRemind } from '../../../shell/reminders'

const NONE: readonly TaskResponse[] = []

/** What a tree handle says it does: the tree is moved by its own keys, not picked up. */
const TREE_INSTRUCTIONS = {
  draggable:
    'Alt and the up or down arrow move it. Alt and the left or right arrow move it out a level or in a level. Space opens a menu that moves or selects it.',
}

/** Where a task stands among its siblings, under its parent by name; at the top, by place alone. */
function treePlace(tasks: readonly TaskResponse[], id: TaskId): DragPlace | null {
  const task = tasks.find((t) => t.id === id)
  if (!task) return null
  const siblings = tasks.filter((t) => t.parentId === task.parentId).sort(byRank)
  const parent = task.parentId ? tasks.find((t) => t.id === task.parentId) : undefined
  return {
    in: parent?.title ?? null,
    at: siblings.findIndex((t) => t.id === id) + 1,
    of: siblings.length,
  }
}

/**
 * The tree: one block, a row of column names, then the tasks; `last` is the row that adds a task at
 * the end. Empty, it is those two alone: the empty table says there is nothing, and the row is the
 * way to add. `among` other projects' trees, on the page with all tasks, it is its rows alone, each
 * with a "…": the block and its column names are the page's.
 */
export function TaskTree({
  projectId,
  last,
  among = false,
}: {
  projectId: ProjectId
  last?: ReactNode
  among?: boolean
}) {
  const qc = useQueryClient()
  const allProjects = useProjects()
  const today = useAccountToday()
  // Only the inbox dates its rows: quick capture makes it the one list that grows undecided.
  const inInbox = allProjects.data?.find((p) => p.id === projectId)?.isInbox === true
  // The cache holds exactly what the server returns; the rows are derived, never cached.
  const tasks = useQuery(projectTasksQuery(projectId))
  useHoldsBelow(isFirstRead(tasks))
  const all = tasks.data?.tasks ?? NONE
  const byId = useMemo(() => new Map(all.map((t) => [t.id, t])), [all])
  // Every parent's leaves, from the whole list: a folded parent still says how far along it is.
  const counts = useMemo(() => leafCounts(all), [all])
  const stages = useMemo(
    () => new Map((tasks.data?.stages ?? []).map((stage) => [stage.id, stage])),
    [tasks.data],
  )

  // Said above the tree: a refused move or a depth limit has no single row to sit beside.
  const [error, setError] = useState<string | null>(null)
  // The row being moved to a project, or asked about before it is deleted.
  const [moving, setMoving] = useState<TaskResponse | null>(null)
  const [deleting, setDeleting] = useState<TaskResponse | null>(null)
  const folds = useCollapsed(projectId)
  const shown = useTreeVisibility(projectId, all)
  const rows = useMemo(
    () => flatten(shown.visible, folds.collapsed, all),
    [shown.visible, folds.collapsed, all],
  )
  /** The rows as the cache holds them now, a move ahead of the screen while it is drawn. */
  const rowsNow = () => {
    const now = qc.getQueryData(projectTasksQuery(projectId).queryKey)
    return now ? flatten(shown.visibleOf(now.tasks), folds.collapsed, now.tasks) : rows
  }

  // The tree's single tab stop follows focus; if that row has gone, the first row takes it.
  const [activeId, setActiveId] = useState<TaskId | null>(null)
  const tabId = rows.some((r) => r.id === activeId) ? activeId : (rows[0]?.id ?? null)

  // Each row's handle, which focus moves between.
  const handles = useRowRefs()
  const { openId: asked, setOpenId } = useTreeParams({
    rows: handles,
    tasks: tasks.data?.tasks,
    unfold: folds.unfold,
    showFinished: shown.reveal,
    onRevealed: setActiveId,
  })
  const own = useOwnTask(asked, asked !== null && byId.has(asked))
  const openId = among ? own.openId : asked
  // The pane can move or delete its task: focus then goes to a neighbouring row, not to <body>.
  const pane = useRowPane({
    rows: handles,
    tasks: all,
    settled: tasks.isSuccess,
    openId,
    setOpenId,
    heading: pageHeading,
    ...(among && { elsewhere: own }),
  })
  const openTask = pane.openTask
  const decides = inInbox && !among
  /**
   * Asks where a row goes, or whether it does. Gone, it leaves the focus to the next line; the last
   * one, to the one before.
   */
  const after = useRef<readonly TaskId[]>([])
  const askAbout = (id: TaskId, ask: (task: TaskResponse | null) => void) => {
    after.current = rowsAfter(rows, id)
    ask(byId.get(id) ?? null)
  }
  const goOn = () => {
    // Once the question has closed, and handed back a focus that is no longer there.
    setTimeout(() => {
      const next = after.current.map(handles.get).find((el) => el !== null) ?? pageHeading()
      next?.focus()
    })
  }

  const actions = useTaskActions()
  /** Every status change the tree makes: a row finished here stays on screen, however it was. */
  const setStatus = (id: TaskId, status: StatusMove) => {
    setError(null)
    if (status !== REOPEN && isFinished(status)) shown.keep([id])
    actions.setStatus(id, status)
  }
  const adder = useInlineAdd({
    projectId,
    unfold: folds.unfold,
    onRefuse: setError,
    focus: (id) => handles.get(id)?.focus(),
  })
  const picked = useBulkSelection({
    projectId,
    tasks: all,
    visible: rows.map((r) => r.id),
    onFinished: shown.keep,
    onError: setError,
  })

  const closedInspector = useCloseIfOpen()
  useDocumentKeys(SELECTION_KEYS, {
    clear: (e) => {
      if (picked.selected.size === 0 || isTypingTarget(e.target)) return false
      // What is open beside the list closes first.
      if (closedInspector()) return
      if (isTaskInAddress()) pane.close()
      else picked.clear()
    },
  })

  const childless = () => new Set(all.filter((t) => t.repeat).map((t) => t.id))
  // Distance, so a plain click on the handle (to focus it) is not taken for a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const { run, onDragEnd } = useTreeMove({
    projectId,
    rows: rowsNow,
    childless,
    folds,
    onError: setError,
  })

  // How far the dragged row has gone sideways, which is the depth it asks for.
  const dx = useRef(0)
  const dropPlan = (id: string, over: string) => {
    const rows = rowsNow()
    const to = dragSlot(rows, id, over, dx.current)
    return to && planDrop({ rows, ...to, childless: childless() })
  }
  const announcements = dragAnnouncements({
    name: (id) => byId.get(idFrom(taskId, id))?.title ?? '',
    from: (id) => treePlace(all, idFrom(taskId, id)),
    placeOf: (id, over) => {
      const plan = dropPlan(id, over)
      if (!plan?.ok) return treePlace(all, idFrom(taskId, id))
      const { ok: _, ...body } = plan
      return treePlace(
        applyMove([...all], idFrom(taskId, id), { projectId, ...body }),
        idFrom(taskId, id),
      )
    },
    refused: (id, over) => {
      const plan = over && dropPlan(id, over)
      return plan && !plan.ok && plan.reason !== 'unchanged' ? REFUSED[plan.reason] : null
    },
  })

  const menu = useRowMenu(handles)
  const remind = useRemind()
  const onKeyDown = useTreeKeys({
    rows: rowsNow,
    statusOf: (id) => byId.get(id)?.status ?? 'todo',
    setStatus: (row, status) =>
      row.hasChildren ? setError(DERIVED_STATUS) : setStatus(row.id, status),
    open: (id) => setOpenId(id),
    addChild: (row) =>
      byId.get(row.id)?.repeat
        ? setError('A repeating task can’t hold subtasks')
        : adder.addChild(row),
    addSibling: (row) => adder.start(row.parentId, row.id),
    move: run,
    select: picked.toggle,
    toggle: folds.toggle,
    focusRow: (row) => {
      if (row) handles.get(row.id)?.focus()
    },
    moveTo: inInbox ? (id) => askAbout(id, setMoving) : undefined,
    remind: (id) => {
      const t = byId.get(id)
      if (t) remind({ type: 'task', id, title: t.title })
    },
    menu: menu.openByKey,
    selected: () => {
      const id = handles.focused()
      const t = id && byId.get(id)
      return t
        ? {
            id,
            title: t.title,
            moveTo: () => askAbout(id, setMoving),
            remove: () => askAbout(id, setDeleting),
            grows: !t.repeat,
          }
        : null
    },
  })

  /** What the grip's menu moves a row by: a drag's moves, for a press. */
  const gripMoves = (row: FlatRow): GripAct[] => {
    const moves = treeMoves(rowsNow(), row.id, run)
    // The rows its level is measured by: the first of a group has none to go under.
    const at = rows.findIndex((r) => r.id === row.id)
    const under = (rows[at - 1]?.depth ?? 0) >= row.depth
    return [
      { label: 'Move up', keys: 'Alt+↑', run: moves?.up ?? null },
      { label: 'Move down', keys: 'Alt+↓', run: moves?.down ?? null },
      { label: 'Move one level in', keys: 'Alt+→', run: (under && moves?.indent) || null },
      {
        label: 'Move one level out',
        keys: 'Alt+←',
        run: (row.depth > 1 && moves?.outdent) || null,
      },
    ]
  }

  /** Up and down for its "…", from the rows as they are when it is pressed. */
  const rowMoves = (id: TaskId) => {
    const can = treeMoves(rows, id, run)
    const go = (way: 'up' | 'down') => () => treeMoves(rowsNow(), id, run)?.[way]?.()
    return can && { up: can.up && go('up'), down: can.down && go('down') }
  }

  const stageOf = (id: StageId | null) => {
    const stage = id === null ? undefined : stages.get(id)
    return stage ? { name: stage.name, quiet: stage.collapsed } : null
  }

  // The input sits after the last visible row of its parent's subtree (or of the whole list for
  // the root level): the end of the sibling group, where the server will put the new task.
  let inputSlot = -1
  let inputDepth = 1
  if (adder.adding) {
    const parentId = adder.adding.parentId
    const at = parentId === null ? -1 : rows.findIndex((r) => r.id === parentId)
    inputSlot = at < 0 ? rows.length : at + blockLength(rows, at)
    inputDepth = at < 0 ? 1 : rows[at]!.depth + 1
  }
  // Each group's "12 done" goes after the last row it would show among: at the end of its parent's
  // block, or of the list for the project's own. Nested ones that end together are said innermost
  // first.
  const doneAfter = new Map<number, { group: DoneGroup; depth: number }[]>()
  const sayDone = (at: number, group: DoneGroup, depth: number) => {
    const counts = shown.closed.get(group)
    if (!counts || (shown.isOpen(group) ? counts.all : counts.hidden) === 0) return
    // Deepest first, the project's own last: each closes the block it belongs to.
    const here = [...(doneAfter.get(at) ?? []), { group, depth }]
    doneAfter.set(
      at,
      here.sort((a, b) => b.depth - a.depth),
    )
  }
  rows.forEach((row, i) => {
    if (row.hasChildren && !row.collapsed) sayDone(i + blockLength(rows, i), row.id, row.depth + 1)
  })
  sayDone(rows.length, 'top', 1)
  const doneRows = (at: number) =>
    (doneAfter.get(at) ?? []).map(({ group, depth }) => {
      const open = shown.isOpen(group)
      return (
        // Not a row of the list: a way to show some. `none`, so it is not counted among them.
        <li key={`done:${group}`} role="none" data-done-group={group} className={treeRow()}>
          <div className="col-span-full" style={{ paddingLeft: titleStart(depth) }}>
            {/* The app's word about the rows, not one of them: in italics, with a fold to open. */}
            <button
              type="button"
              onClick={() => shown.toggle(group)}
              aria-pressed={open}
              className="-ml-1.5 flex h-7 items-center gap-1 rounded-control px-1.5 text-meta text-muted italic hover:bg-hover hover:text-ink"
            >
              <CollapseIcon
                size={12}
                aria-hidden="true"
                className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
              />
              {(open ? hideWords : foldedWords)(shown.closed.get(group)!)}
            </button>
          </div>
        </li>
      )
    })

  const input = adder.adding && (
    <NewTaskInput
      depth={inputDepth}
      onCommit={adder.commit}
      onCancel={adder.cancel}
      error={adder.error}
    />
  )

  const mover = moving && (
    <MoveTask
      task={moving}
      height={rows.find((r) => r.id === moving.id)?.subtreeHeight ?? 1}
      onClose={() => setMoving(null)}
      // Moved in its own tree, it is still there: only the inbox loses it.
      {...(decides && { onMoved: goOn })}
    />
  )

  // Reading or not read: the tree's own block says so, and never draws an empty project with its
  // "New task".
  if (isUnread(tasks)) {
    const failed = <BlockFailed what="tasks" onRetry={() => void tasks.refetch()} />
    return among ? (
      failed
    ) : (
      <div className="rounded-container border border-line bg-panel">{failed}</div>
    )
  }
  if (tasks.isPending) return among ? null : <TreeLoading />

  return (
    <>
      <SelectionBar
        count={picked.selected.size}
        projects={allProjects.data ?? []}
        currentProjectId={projectId}
        onFinish={() => void picked.finish()}
        onAssign={(to) => void picked.assign(to)}
        onMove={(to) => void picked.moveTo(to)}
        onClear={picked.clear}
        busy={picked.busy}
      />
      {error && (
        <p role="alert" className={`text-ui text-stop-t ${among ? 'px-3 py-2' : 'mt-4'}`}>
          {error}
        </p>
      )}
      <div
        className={
          among
            ? undefined
            : `${TREE_BOX} overflow-hidden rounded-container border border-line bg-panel`
        }
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{ announcements, screenReaderInstructions: TREE_INSTRUCTIONS }}
          onDragStart={() => (dx.current = 0)}
          onDragMove={({ delta }) => (dx.current = delta.x)}
          onDragEnd={onDragEnd}
        >
          <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
            {decides && (rows.length > 0 ? <InboxHead /> : <InboxEmpty />)}
            {!among && !decides && <TreeHead name="Name" room={MORE_ROOM} />}
            <ul data-task-tree className="flex flex-col">
              {/* One flat list with the input keyed beside the rows, not inside the one it follows:
                when a created row lands the input moves after it instead of being rebuilt, and an
                Enter typed into a rebuilt box would be dropped. */}
              {rows.flatMap((row, i) => [
                <TaskRow
                  key={row.id}
                  row={row}
                  task={byId.get(row.id)}
                  aged={inInbox}
                  counts={row.hasChildren ? counts.get(row.id) : undefined}
                  opensGroup={row.hasChildren && row.depth === 1 && i > 0}
                  stage={stageOf(byId.get(row.id)?.stageId ?? null)}
                  blockedBy={tasks.data?.blockers[row.id]}
                  organisations={tasks.data?.organisations[row.id]}
                  state={{
                    open: row.id === openTask?.id,
                    selected: picked.selected.has(row.id),
                    tabStop: row.id === tabId,
                  }}
                  handleRef={handles.ref(row.id)}
                  on={{
                    focus: () => setActiveId(row.id),
                    setStatus: (status) => setStatus(row.id, status),
                    toggle: () => folds.toggle(row.id),
                    keyDown: (e) => onKeyDown(e, row.id),
                    open: () => setOpenId(row.id),
                    toggleSelected: () => picked.toggle(row.id),
                    moves: () => gripMoves(row),
                    addChild: () => adder.addChild(row),
                  }}
                  onMenu={() => menu.open(row.id)}
                  {...(decides &&
                    byId.has(row.id) && {
                      inbox: {
                        onMove: () => askAbout(row.id, setMoving),
                        onDelete: () => askAbout(row.id, setDeleting),
                      },
                      more: (
                        <TaskRowMore
                          task={byId.get(row.id)!}
                          assign={actions.assign}
                          onOpen={() => setOpenId(row.id)}
                          onStatus={row.hasChildren ? undefined : (to) => setStatus(row.id, to)}
                          onAddChild={() => adder.addChild(row)}
                          onMove={() => askAbout(row.id, setMoving)}
                          onDelete={() => askAbout(row.id, setDeleting)}
                          held={menu.held(row.id)}
                        />
                      ),
                    })}
                  {...(!decides &&
                    byId.has(row.id) && {
                      more: (
                        <TreeRowMore
                          task={byId.get(row.id)!}
                          isParent={row.hasChildren}
                          today={today}
                          moves={rowMoves(row.id)}
                          onOpen={() => setOpenId(row.id)}
                          onAddChild={() => adder.addChild(row)}
                          onMove={() => askAbout(row.id, setMoving)}
                          onDelete={() => askAbout(row.id, setDeleting)}
                          held={menu.held(row.id)}
                        />
                      ),
                    })}
                />,
                ...(inputSlot === i + 1 ? [<Fragment key="new-task">{input}</Fragment>] : []),
                ...doneRows(i + 1),
              ])}
              {rows.length === 0 && doneRows(0)}
            </ul>
          </SortableContext>
        </DndContext>
        {/* After the list, not in it: it is a way to add a row, not one of them. */}
        {last}
      </div>
      {mover}
      {deleting && (
        <DeleteFromRow task={deleting} onClose={() => setDeleting(null)} onDeleted={goOn} />
      )}
      {openTask && <TaskDetail task={openTask} steps={pane.steps} onClose={pane.close} />}
    </>
  )
}

/** The inbox with nothing to decide: the line above "New task". */
export function InboxEmpty() {
  return <p className="px-4 py-3 text-ui text-muted">Nothing in the Inbox.</p>
}

/** The tree's block in grey rows under its column names, after the first 300 ms. */
function TreeLoading() {
  const shown = useDelayed()
  if (!shown) return null
  const cols = treeCol()
  return (
    <div
      aria-busy="true"
      className={`${TREE_BOX} overflow-hidden rounded-container border border-line bg-panel`}
    >
      <TreeHead name="Name" room={MORE_ROOM} />
      <div className="flex flex-col py-1">
        {[62, 48, 55, 40].map((width, i) => (
          <div key={i} className={`${treeRow()} ${MORE_ROOM}`}>
            <span className="flex items-center gap-2.5">
              <span className="size-4 shrink-0 rounded-full bg-line" />
              <span className="h-2.5 rounded-small bg-line" style={{ width: `${width}%` }} />
            </span>
            {space.team && <span className={cols.person} />}
            <span className={cols.status} />
            <span className={cols.stage} />
            <span className={`h-2.5 w-12 rounded-small bg-line opacity-60 ${cols.noProgress}`} />
            <span className={`h-2.5 w-12 rounded-small bg-line opacity-60 ${cols.planned}`} />
            <span className={`h-2.5 w-10 rounded-small bg-line opacity-60 ${cols.due}`} />
          </div>
        ))}
      </div>
    </div>
  )
}

/** The page's name, in the head drawn at this width: focus goes there when no row is left. */
export const pageHeading = () =>
  [...document.querySelectorAll('h1')].find((h) => h.checkVisibility()) ?? null

/** The column names, each where its column shows; `room` as the rows leave it for their "…". */
export function TreeHead({
  name,
  room = '',
  reminded = false,
}: {
  name: string
  room?: string
  /** With the column of a reminder's day. */
  reminded?: boolean
}) {
  const cell = 'h-8 items-center'
  const cols = treeCol()
  return (
    <div
      role="presentation"
      aria-hidden="true"
      data-tree-head
      className={`${treeRow(reminded)} ${TABLE_HEAD} ${room}`}
    >
      <span className={`flex ${cell}`}>{name}</span>
      {space.team && <span className={`${cell} ${cols.person}`}>Person</span>}
      <span className={`${cell} ${cols.status}`}>Status</span>
      <span className={`${cell} ${cols.stage}`}>Stage</span>
      <span className={`${cell} ${cols.noProgress}`}>Progress</span>
      <span className={`${cell} ${cols.planned}`}>Planned</span>
      {reminded && <span className={`${cell} ${cols.remind}`}>Reminder</span>}
      <span className={`${cell} ${cols.due}`}>Due</span>
    </div>
  )
}
