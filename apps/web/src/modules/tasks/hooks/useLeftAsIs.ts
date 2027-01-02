import type { TaskId } from '@ctws/contracts'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { isGone } from '../../../platform/http/gone'
import { problemText } from '../../../platform/http/api'
import { changedSince, isAsItIsNow } from '../../../platform/http/ifStill'
import { space } from '../../../platform/http/space'
import { useUndo } from '../../../platform/ui/undo'
import { useShowInInspector } from '../../../shell/inspector'
import { stillThereQuery } from '../api'
import { leftOne, type WhyLeft } from '../logic/groupWords'

/**
 * Why an Undo of a task was refused for good, in a team; null for a failure that may pass. What is
 * not found can be the task or the place it was to go back to, so the task is looked for.
 */
export async function whyLeft(
  qc: QueryClient,
  id: TaskId,
  error: unknown,
): Promise<WhyLeft | null> {
  if (!space.team || !isAsItIsNow(error)) return null
  const since = changedSince(error)
  if (since) return { why: 'changed', by: since.by }
  if (!isGone(error)) return { why: 'refused', because: problemText(error) ?? '' }
  const isThere = await qc.fetchQuery({ ...stillThereQuery(id), staleTime: 0 }).then(
    () => true,
    (e: unknown) => (isGone(e) ? false : Promise.reject(e as Error)),
  )
  return { why: isThere ? 'place' : 'deleted' }
}

/** Runs the Undo of one task, and says why it stays where nobody has changed it since. */
export function useUndoOfOne() {
  const qc = useQueryClient()
  const say = useUndo()
  const open = useShowInInspector()
  return async <T>(
    { id, title }: { id: TaskId; title: string },
    undo: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await undo()
    } catch (e) {
      const left = await whyLeft(qc, id, e)
      if (!left || left.why === 'changed') throw e
      const said = leftOne({ title, ...left })
      if (left.why === 'deleted') say.note(said)
      else say.tell(said, { label: 'Open', onPress: () => open({ type: 'task', id }) })
    }
  }
}
