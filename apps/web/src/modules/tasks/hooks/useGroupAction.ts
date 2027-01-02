import type { ChangedTaskResponse, TaskId, TaskResponse } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isGone } from '../../../platform/http/gone'
import { isOffline, offlineRefusal } from '../../../platform/http/online'
import { space } from '../../../platform/http/space'
import { useUndo } from '../../../platform/ui/undo'
import { useShowInInspector } from '../../../shell/inspector'
import { ROW_WRITES, taskKeys, taskQuery } from '../api'
import { whyLeft } from './useLeftAsIs'
import {
  type LeftAsIs,
  leftWords,
  type NextKept,
  nextKeptWords,
  notSavedWords,
  putBackWords,
} from '../logic/groupWords'

/** One task of a group action. */
export type Member = {
  id: TaskId
  title: string
  write: () => Promise<unknown>
  /** Whether what the action gave it is still so: changed since, an Undo leaves it. */
  isAsGiven: (task: TaskResponse) => boolean
  /** `away` are the members not put back, itself among them. */
  back: (away: ReadonlySet<TaskId>) => Promise<ChangedTaskResponse | void>
}

/**
 * One action on several tasks, with one line at the foot for all of it once each is saved. Those
 * that are not saved are said, with a Retry for them alone; the Undo then is for every one.
 */
export function useGroupAction() {
  const qc = useQueryClient()
  const say = useUndo()
  const open = useShowInInspector()
  /** Writes each, one after another, and gives those that failed. */
  const run = useMutation({
    mutationFn: async ({ members, write, onPass }: Pass) => {
      const failed: Member[] = []
      let error: unknown = null
      for (const m of members)
        try {
          await write(m)
        } catch (e) {
          if (failed.length === 0) error = e
          failed.push(m)
        }
      onPass?.({ failed, error })
      return failed
    },
    scope: ROW_WRITES,
    meta: { changes: ['task'], awaits: [taskKeys.all], ownsError: true },
  })

  /** Again for those of `all` that are left, by Retry, until none is; then `done`. */
  const until = async (all: number, pass: Pass, done: () => void) => {
    const failed = await run.mutateAsync(pass)
    if (failed.length === 0) return done()
    say.failed(
      () => void until(all, { ...pass, members: failed }, done),
      null,
      notSavedWords(failed.length, all),
    )
  }

  const putBack = async (members: readonly Member[]) => {
    if (isOffline()) throw offlineRefusal()
    const away = new Set(members.map((m) => m.id))
    // Looked at once: what a Retry goes on with is changed already, by this Undo.
    const begun = new Set<TaskId>()
    let changed = 0
    const left: (LeftAsIs & { id: TaskId })[] = []
    const kept: NextKept[] = []
    const write = async (m: Member) => {
      // In a team the write itself asks, under the lock, and hears who it was.
      if (space.team) {
        try {
          const back = await m.back(away)
          if (back?.nextKept) kept.push({ title: m.title, by: back.nextKept.by })
        } catch (e) {
          const why = await whyLeft(qc, m.id, e)
          if (!why) throw e
          left.push({ id: m.id, title: m.title, ...why })
          return
        }
        away.delete(m.id)
        return
      }
      if (!begun.has(m.id)) {
        const now = await qc
          .fetchQuery({ ...taskQuery(m.id), staleTime: 0 })
          .catch((e: unknown) => (isGone(e) ? null : Promise.reject(e as Error)))
        if (!now || !m.isAsGiven(now)) {
          changed++
          return
        }
        begun.add(m.id)
      }
      await m.back(away)
      away.delete(m.id)
    }
    // The last first, so that each finds the one it stood before.
    await until(members.length, { members: [...members].reverse(), write }, () => {
      if (changed > 0) say.note(putBackWords(members.length - changed, changed))
      const [one] = left
      const next = kept.length > 0 ? nextKeptWords(kept) : ''
      if (!one) return next ? say.note(next) : undefined
      const said = `${leftWords(members.length - left.length, left)} ${next}`.trim()
      if (left.length > 1 || one.why === 'deleted') say.note(said)
      else say.tell(said, { label: 'Open', onPress: () => open({ type: 'task', id: one.id }) })
    })
  }

  return async (members: readonly Member[], said: string, onPass?: Pass['onPass']) => {
    if (members.length === 0) return onPass?.({ failed: [], error: null })
    await until(members.length, { members, write: (m) => m.write(), onPass }, () =>
      say.offer({ said, undo: () => putBack(members) }),
    )
  }
}

type Pass = {
  members: readonly Member[]
  write: (m: Member) => Promise<unknown>
  /** Those not saved and the first one's error, before the lists are read again. */
  onPass?: ((passed: { failed: readonly Member[]; error: unknown }) => void) | undefined
}
