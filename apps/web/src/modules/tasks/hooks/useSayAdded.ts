import type { ProjectId, TaskId, TaskResponse, TaskStatus } from '@ctws/contracts'
import { isGone } from '../../../platform/http/gone'
import { ifStill, unlessOthers } from '../../../platform/http/ifStill'
import { useUndo } from '../../../platform/ui/undo'
import { useRefresh } from '../../../shell/registry'
import { patchTask, taskKeys, unmakeTask } from '../api'
import { leftBy, lostWords, ownBefore } from '../logic/tree/applyMove'

/**
 * Says what a new subtask took from the task it is under, its plan or its status, and offers all of
 * it back. `before` is the project's tasks as they were without it. `said` is what is said when it
 * took nothing; without it, nothing is.
 */
export function useSayAdded() {
  const say = useUndo()
  const refresh = useRefresh()
  return (
    made: { id: TaskId; projectId: ProjectId; parentId: TaskId | null; status: TaskStatus },
    before: readonly TaskResponse[],
    said?: string,
  ) => {
    const changed = lostWords(before, made.parentId, made.status)
    const lost = changed ? ownBefore(before, made.parentId) : null
    const words = changed ? `Added. ${changed}` : said
    if (!words) return
    let isTaken = false
    say.offer({
      said: words,
      undo: async () => {
        // Tried again after the second write failed, the first is done. So it is where the task is
        // gone already: an answer was lost, or somebody else deleted it.
        if (!isTaken)
          await unmakeTask(made.id).catch((e: unknown) => {
            if (!isGone(e)) throw e
          })
        isTaken = true
        if (lost)
          await unlessOthers(patchTask(lost.id, { ...lost.body, ...ifStill(leftBy(made.status)) }))
        await refresh(['task'], [taskKeys.list(made.projectId)])
      },
    })
  }
}
