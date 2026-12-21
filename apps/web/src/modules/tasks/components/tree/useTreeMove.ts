import { refusalText } from '../../../../platform/http/retry'
import { useUndo } from '../../../../platform/ui/undo'
import { type DragEndEvent } from '@dnd-kit/core'
import {
  type ProjectId,
  type TaskId,
  type TaskPosition,
  type UpdateTaskBody,
} from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { moveTask, patchTask, type ProjectTasks, projectTasksQuery, ROW_WRITES } from '../../api'
import { applyMove, ownBefore, placeOf } from '../../logic/tree/applyMove'
import { planDrop } from '../../logic/tree/drop'
import { blockLength, type FlatRow } from '../../logic/tree/flatten'
import { INDENT_PX } from '../TaskRowParts'
import type { useCollapsed } from './useCollapsed'

/**
 * Moving rows, by drag or by key: the plan is checked here and one it refuses is said through
 * `onError`. The cache moves at once and the move can be undone; a save that fails puts it back.
 */
export function useTreeMove({
  projectId,
  rows: rowsNow,
  folds,
  onError,
}: {
  projectId: ProjectId
  /** The rows as they are now, which a drop is planned against. */
  rows: () => readonly FlatRow<TaskId>[]
  folds: Pick<ReturnType<typeof useCollapsed>, 'collapsed' | 'fold' | 'unfold'>
  /** Why a drop was refused, or null when one goes ahead. */
  onError: (message: string | null) => void
}) {
  const qc = useQueryClient()
  const say = useUndo()
  const key = projectTasksQuery(projectId).queryKey
  const move = useMutation({
    mutationFn: ({ id, body }: { id: TaskId; body: TaskPosition; unfolded?: TaskId }) =>
      moveTask(id, body),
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
      say.failed(() => move.mutate(vars), refusalText(e))
    },
    scope: ROW_WRITES,
    meta: { changes: ['task'], awaits: [key], ownsError: true },
  })

  // The second half of undoing a move that made a task a parent: the server gives it back as a
  // leaf with the status its subtask left it and no plan, not with its own.
  const restore = useMutation({
    mutationFn: ({ id, body }: { id: TaskId; body: UpdateTaskBody }) => patchTask(id, body),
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
    const plan = planDrop({ rows, draggedId, slot, wantedDepth })
    if (!plan.ok) {
      if (plan.reason === 'own-subtree') onError('A task cannot move inside itself')
      else if (plan.reason === 'too-deep') onError('Too deep to move it there')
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
    move.mutate({ id: draggedId, body, ...(unfolded ? { unfolded } : {}) })
    if (back)
      say.offer({
        said: 'Moved',
        undo: async () => {
          await move.mutateAsync({ id: draggedId, body: back })
          if (lost) await restore.mutateAsync(lost)
        },
      })
  }

  const onDragEnd = ({ active, over, delta }: DragEndEvent) => {
    const rows = rowsNow()
    const from = rows.findIndex((r) => r.id === active.id)
    const overIndex = over ? rows.findIndex((r) => r.id === over.id) : -1
    if (from < 0 || overIndex < 0) return
    // Dropping below the target lands after its whole visible block, not inside it.
    const slot = overIndex > from ? overIndex + blockLength(rows, overIndex) : overIndex
    run(rows, rows[from]!.id, slot, rows[from]!.depth + Math.round(delta.x / INDENT_PX))
  }

  return { run, onDragEnd }
}
