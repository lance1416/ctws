import { useMutation } from '@tanstack/react-query'
import type { TaskPosition, TaskId, UpdateTaskBody } from '@ctws/contracts'
import { isOffline, offlineRefusal } from '../../../platform/http/online'
import { moveTask, patchTask, ROW_WRITES, taskKeys } from '../api'

/** A write of an Undo: a task back to its place, or its own fields back. */
export type Step = { id: TaskId; to: TaskPosition } | { id: TaskId; body: UpdateTaskBody }

/**
 * An Undo that takes several writes. They go in order, each gone from `steps` once it is saved: a
 * Retry goes on from the one that failed. Offline, none is sent.
 */
export function useTakeBack() {
  const run = useMutation({
    mutationFn: async (steps: Step[]) => {
      while (steps.length > 0) {
        const step = steps[0]!
        await ('to' in step ? moveTask(step.id, step.to) : patchTask(step.id, step.body))
        steps.shift()
      }
    },
    scope: ROW_WRITES,
    // The undo says it failed.
    meta: { changes: ['task'], awaits: [taskKeys.all], ownsError: true },
  })
  return (steps: Step[]) => () =>
    isOffline() ? Promise.reject(offlineRefusal()) : run.mutateAsync(steps)
}
