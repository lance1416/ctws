import type { TaskId } from '@ctws/contracts'
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { ifStill } from '../../../platform/http/ifStill'
import { refusalText } from '../../../platform/http/retry'
import { useUndo } from '../../../platform/ui/undo'
import {
  keepTask,
  patchTask,
  ROW_WRITES,
  taskKeys,
  WRITE_AWAITS,
  type UntouchedTasks,
} from '../api'
import { nextKeptWords } from '../logic/groupWords'
import { useUndoOfOne } from './useLeftAsIs'

type Row = { id: TaskId; title: string }

/**
 * Keep and Drop on the review's untouched tasks. The row and the count change at once and the
 * save follows; one that fails puts them back and says so.
 */
export function useUntouchedActions() {
  const qc = useQueryClient()
  const say = useUndo()
  const undoOfOne = useUndoOfOne()
  const take = async (id: TaskId) => {
    await qc.cancelQueries({ queryKey: taskKeys.untouched })
    const was = qc.getQueriesData<UntouchedTasks>({ queryKey: taskKeys.untouched })
    qc.setQueriesData<UntouchedTasks>({ queryKey: taskKeys.untouched }, (old) =>
      old?.tasks.some((t) => t.id === id)
        ? { tasks: old.tasks.filter((t) => t.id !== id), total: old.total - 1 }
        : old,
    )
    return was
  }
  const putBack = (was: [QueryKey, UntouchedTasks | undefined][] | undefined) => {
    for (const [key, data] of was ?? []) qc.setQueryData(key, data)
  }

  const kept = useMutation({
    mutationFn: ({ id }: Row) => keepTask(id),
    onMutate: ({ id }) => take(id),
    onError: (e, row, was) => {
      putBack(was)
      say.failed(() => kept.mutate(row), refusalText(e))
    },
    scope: ROW_WRITES,
    // Keeping is not a change to the task: only this list reads it.
    meta: { changes: [], awaits: [taskKeys.untouched], ownsError: true },
  })
  const undone = useMutation({
    mutationFn: ({ id }: Row) =>
      patchTask(id, { status: 'backlog', ...ifStill({ status: 'cancelled' as const }) }),
    scope: ROW_WRITES,
    meta: { changes: ['task'], awaits: WRITE_AWAITS, ownsError: true },
  })
  const offer = (row: Row) =>
    say.offer({
      said: `Dropped ${row.title}`,
      undo: async () => {
        const back = await undoOfOne(row, () => undone.mutateAsync(row))
        if (back?.nextKept) say.note(nextKeptWords([{ title: row.title, by: back.nextKept.by }]))
      },
    })
  const dropped = useMutation({
    mutationFn: ({ id }: Row) => patchTask(id, { status: 'cancelled' }),
    onMutate: ({ id }) => take(id),
    onError: (e, row, was) => {
      putBack(was)
      say.failed(() => {
        dropped.mutate(row)
        offer(row)
      }, refusalText(e))
    },
    scope: ROW_WRITES,
    meta: { changes: ['task'], awaits: WRITE_AWAITS, ownsError: true },
  })

  return {
    keep: (row: Row) => kept.mutate(row),
    drop: (row: Row) => {
      dropped.mutate(row)
      offer(row)
    },
  }
}
