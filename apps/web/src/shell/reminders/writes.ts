import { useMutation, useQueryClient } from '@tanstack/react-query'
import { holdSent, type SentText, sentTextEnded } from '../../platform/forms/useSentText'
import { inTurn, newerWaits } from '../../platform/http/inTurn'
import { isOffline, OFFLINE_WHY } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { serverNow } from '../../platform/time/serverClock'
import { useUndo } from '../../platform/ui/undo'
import {
  dismissReminder,
  reminderKeys,
  restoreReminder,
  setReminder,
  type Kept,
  type Own,
  type Reminded,
  type Reminder,
  type Set,
} from './api'

/** What the writes of a thing's reminder wait their turn under, and its reason is held under. */
export const turnOf = (thing: Reminded) => `reminder:${thing.type}:${thing.id}`
const same = (a: Reminded) => (r: Reminder) => r.object.type === a.type && r.object.id === a.id

/**
 * Setting, moving and taking away a reminder. Each shows at once and is put back if the server
 * refuses; offline nothing moves and the foot says why. One taken away is offered back:
 * the rest is undone by doing it again.
 */
export function useReminderWrites() {
  const qc = useQueryClient()
  const say = useUndo()

  /** The thing's reminder and the full list as they will be, and what they were. */
  const show = async (thing: Reminded, next: Set | null) => {
    await qc.cancelQueries({ queryKey: reminderKeys.all })
    // A thread's page reads it by another of its messages.
    const reads = qc
      .getQueriesData<Own | null>({ queryKey: reminderKeys.ofAny })
      .filter(([, own]) => own?.on.type === thing.type && own.on.id === thing.id)
    const was = {
      of: [
        ...reads,
        [reminderKeys.of(thing), qc.getQueryData<Own | null>(reminderKeys.of(thing))] as const,
      ],
      list: qc.getQueryData<Reminder[]>(reminderKeys.list),
    }
    // Until it is read again, set now.
    const own = next && { ...next, on: thing, createdAt: serverNow().toISOString() }
    for (const [key] of was.of) qc.setQueryData(key, own)
    qc.setQueryData<Reminder[]>(reminderKeys.list, (old) => {
      if (!next) return old?.filter((r) => !same(thing)(r))
      return old
        ?.map((r) => (same(thing)(r) ? { ...r, ...next } : r))
        .toSorted((a, b) => a.onDay.localeCompare(b.onDay))
    })
    return was
  }
  const putBack = (was: Awaited<ReturnType<typeof show>> | undefined) => {
    if (!was) return
    for (const [key, of] of was.of) qc.setQueryData(key, of)
    qc.setQueryData(reminderKeys.list, was.list)
  }

  const set = useMutation({
    mutationFn: ({ thing, body }: { thing: Reminded; body: Set; sent: SentText | null }) =>
      inTurn(turnOf(thing), () => setReminder(thing, body)),
    onMutate: ({ thing, body }) => show(thing, body),
    onError: (e, vars, was) => {
      // One chosen since is what shows, and a Retry would undo it.
      const isReplaced = newerWaits(turnOf(vars.thing))
      sentTextEnded(vars.sent, isReplaced)
      if (isReplaced) return
      putBack(was)
      say.failed(() => set.mutate(vars), refusalText(e))
    },
    onSuccess: (_, { sent }) => sentTextEnded(sent, true),
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  const restore = useMutation({
    mutationFn: ({ thing, was }: { thing: Reminded; was: Kept }) =>
      inTurn(turnOf(thing), () => restoreReminder(thing, was)),
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  const dismiss = useMutation({
    mutationFn: ({ thing }: { thing: Reminded; was: Kept; said: string }) =>
      inTurn(turnOf(thing), () => dismissReminder(thing)),
    onMutate: ({ thing }) => show(thing, null),
    onError: (e, vars, was) => {
      if (newerWaits(turnOf(vars.thing))) return
      putBack(was)
      say.failed(() => dismiss.mutate(vars), refusalText(e))
    },
    onSuccess: (_, { thing, was, said }) =>
      say.offer({ said, undo: () => restore.mutateAsync({ thing, was }) }),
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  /** False offline, when nothing is sent and the foot says why. */
  const online = () => {
    if (!isOffline()) return true
    say.failed(() => {}, OFFLINE_WHY)
    return false
  }

  return {
    /** Sets the thing's reminder, replacing the one it had. `typed`: its reason was written now. */
    set: (thing: Reminded, body: Set, typed = false) => {
      if (!online()) return false
      set.mutate({ thing, body, sent: holdSent(turnOf(thing), typed ? body.why : null) })
      return true
    },
    /** Takes it away, and offers it back as it `was`. */
    dismiss: (thing: Reminded, was: Kept, said = 'Reminder dismissed') => {
      if (!online()) return false
      dismiss.mutate({ thing, was, said })
      return true
    },
  }
}
