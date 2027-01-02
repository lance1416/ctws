import { unlessOthers } from '../../../../platform/http/ifStill'
import { isOffline, OFFLINE_WHY, offlineRefusal } from '../../../../platform/http/online'
import { refusalText } from '../../../../platform/http/retry'
import { space } from '../../../../platform/http/space'
import { useUndo } from '../../../../platform/ui/undo'
import { type DragEndEvent } from '@dnd-kit/core'
import {
  type MadeTaskResponse,
  type ProjectId,
  type TaskId,
  type TaskPosition,
} from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  giveOwnBack,
  type Left,
  moveTask,
  type ProjectTasks,
  projectTasksQuery,
  ROW_WRITES,
} from '../../api'
import { useUndoOfOne } from '../../hooks/useLeftAsIs'
import { applyMove, giveBack, lostWords, ownBefore, placeOf } from '../../logic/tree/applyMove'
import { planDrop } from '../../logic/tree/drop'
import { blockLength, type FlatRow } from '../../logic/tree/flatten'
import { INDENT_PX } from '../TaskRowParts'
import type { useCollapsed } from './useCollapsed'

/** A move back: where the move had left the task, and whether it has gone through. */
type Undoing = { left: Left; isDone: boolean }
/** What the move answered, for its Undo; none yet, or its answer was lost. */
type Answered = { as?: MadeTaskResponse }
type Moving = {
  id: TaskId
  body: TaskPosition
  unfolded?: TaskId
  answered?: Answered
  undo?: Undoing
}

/** Why a drop is not taken, as the tree says it. */
export const REFUSED = {
  'own-subtree': 'A task cannot move inside itself',
  'too-deep': 'Too deep to move it there',
  childless: 'A repeating task can’t hold subtasks',
} as const

/**
 * Where a row dragged over another would land: the slot between rows, and the depth asked for by
 * how far it went sideways. Dropping below the target lands after its whole visible block.
 */
export function dragSlot(
  rows: readonly FlatRow<TaskId>[],
  activeId: string,
  overId: string,
  dx: number,
) {
  const from = rows.findIndex((r) => r.id === activeId)
  const over = rows.findIndex((r) => r.id === overId)
  if (from < 0 || over < 0) return null
  return {
    draggedId: rows[from]!.id,
    slot: over > from ? over + blockLength(rows, over) : over,
    wantedDepth: rows[from]!.depth + Math.round(dx / INDENT_PX),
  }
}

/**
 * Moving rows, by drag or by key: the plan is checked here and one it refuses is said through
 * `onError`. The cache moves at once and the move can be undone; a save that fails puts it back.
 */
export function useTreeMove({
  projectId,
  rows: rowsNow,
  childless,
  folds,
  onError,
}: {
  projectId: ProjectId
  /** The rows as they are now, which a drop is planned against. */
  rows: () => readonly FlatRow<TaskId>[]
  /** The rows nothing may land under now. */
  childless: () => ReadonlySet<TaskId>
  folds: Pick<ReturnType<typeof useCollapsed>, 'collapsed' | 'fold' | 'unfold'>
  /** Why a drop was refused, or null when one goes ahead. */
  onError: (message: string | null) => void
}) {
  const qc = useQueryClient()
  const say = useUndo()
  const undoOfOne = useUndoOfOne()
  const key = projectTasksQuery(projectId).queryKey
  const move = useMutation({
    mutationFn: async ({ id, body, undo, answered }: Moving) => {
      const as = await moveTask(id, body, undo?.left)
      if (undo) undo.isDone = true
      if (answered) answered.as = as
    },
    onMutate: async ({ id, body, unfolded }) => {
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<ProjectTasks>(key)
      // Only the rows move; the rollups are the server's arithmetic and wait for the refetch.
      qc.setQueryData<ProjectTasks>(key, (old) =>
        old ? { ...old, tasks: applyMove(old.tasks, id, body) } : old,
      )
      return { previous, unfolded }
    },
    onError: (e, vars, context) => {
      // Back to what the database holds, and the parent the drop unfolded folds again.
      if (context?.previous) qc.setQueryData(key, context.previous)
      if (context?.unfolded) folds.fold(context.unfolded)
      // Of an Undo, the undo says it.
      if (!vars.undo) say.failed(() => move.mutate(vars), refusalText(e))
    },
    scope: ROW_WRITES,
    meta: { changes: ['task'], awaits: [key], ownsError: true },
  })

  // The second half of undoing a move that made a task a parent: the server gives it back as a
  // leaf with the status its subtask left it and no plan, not with its own.
  const restore = useMutation({
    mutationFn: async ({
      own,
      after,
    }: {
      /** Asked once the move is answered, which an Undo does not wait for. */
      own: () => ReturnType<typeof giveBack>
      after: Undoing
    }) => {
      const back = own()
      // The move back was refused: the task has its subtask still, or is somebody else's work now.
      if (back && after.isDone) await unlessOthers(giveOwnBack(back.id, back.body))
    },
    scope: ROW_WRITES,
    // The undo says it failed.
    meta: { changes: ['task'], awaits: [key], ownsError: true },
  })

  /** Drops `draggedId` at `slot` (an index into `rows`) at `wantedDepth`, if the plan allows it. */
  const run = (
    rows: readonly FlatRow<TaskId>[],
    draggedId: TaskId,
    slot: number,
    wantedDepth: number,
  ) => {
    if (slot < 0 || slot > rows.length) return
    // Offline, the row is not moved first and put back: the foot says why.
    if (isOffline()) return say.failed(() => {}, OFFLINE_WHY)
    const plan = planDrop({
      rows,
      draggedId,
      slot,
      wantedDepth,
      childless: childless(),
    })
    if (!plan.ok) {
      if (plan.reason !== 'unchanged') onError(REFUSED[plan.reason])
      return
    }
    onError(null)
    // A row moved under a folded parent would vanish while sitting in the database, so the
    // parent opens; which one travels with the move, so a refusal can fold it again.
    let unfolded: TaskId | undefined
    if (plan.parentId && folds.collapsed.has(plan.parentId)) {
      folds.unfold([plan.parentId])
      unfolded = plan.parentId
    }
    const body: TaskPosition = { projectId, parentId: plan.parentId }
    if (plan.beforeId) body.beforeId = plan.beforeId
    if (plan.afterId) body.afterId = plan.afterId
    const before = qc.getQueryData<ProjectTasks>(key)?.tasks ?? []
    const back = placeOf(before, draggedId, projectId)
    const lost = ownBefore(before, plan.parentId)
    const moved = before.find((t) => t.id === draggedId)
    const changed = moved ? lostWords(before, plan.parentId, moved.status) : null
    const answered: Answered = {}
    move.mutate({ id: draggedId, body, answered, ...(unfolded ? { unfolded } : {}) })
    if (back)
      say.offer({
        said: changed ? `Moved. ${changed}` : 'Moved',
        undo: async () => {
          if (isOffline()) throw offlineRefusal()
          // Asked for together: what is written next waits for both, and does not come between.
          const undo: Undoing = {
            left: { projectId, parentId: plan.parentId, stageId: moved?.stageId ?? null },
            isDone: false,
          }
          await undoOfOne({ id: draggedId, title: moved?.title ?? '' }, () =>
            Promise.all([
              move.mutateAsync({ id: draggedId, body: back, undo }),
              (lost || space.team) &&
                restore.mutateAsync({
                  own: () => giveBack(answered.as ?? { status: moved!.status }, lost),
                  after: undo,
                }),
            ]),
          )
        },
      })
  }

  const onDragEnd = ({ active, over, delta }: DragEndEvent) => {
    const rows = rowsNow()
    const to = over && dragSlot(rows, String(active.id), String(over.id), delta.x)
    if (to) run(rows, to.draggedId, to.slot, to.wantedDepth)
  }

  return { run, onDragEnd }
}
