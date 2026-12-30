import { useMutation, useQueryClient } from '@tanstack/react-query'
import { inTurn, newerWaits } from '../../platform/http/inTurn'
import { isOffline, OFFLINE_WHY } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import {
  dismissReminder,
  reminderKeys,
  restoreReminder,
  setReminder,
  type Reminded,
  type Reminder,
  type Set,
} from './api'

const turnOf = (thing: Reminded) => `reminder:${thing.type}:${thing.id}`
const same = (a: Reminded) => (r: Reminder) => r.object.type === a.type && r.object.id === a.id

/**
 * Setting, moving and taking away a reminder. Each shows at once and is put back if the server
 * refuses; offline nothing moves and the foot says why. Only Dismiss in a list is offered
 * back: the rest is undone by doing it again.
 */
export function useReminderWrites() {
  const qc = useQueryClient()
  const say = useUndo()

  /** The thing's reminder and the full list as they will be, and what they were. */
  const show = async (thing: Reminded, next: Set | null) => {
    await qc.cancelQueries({ queryKey: reminderKeys.all })
    const was = {
      of: qc.getQueryData<Set | null>(reminderKeys.of(thing)),
      list: qc.getQueryData<Reminder[]>(reminderKeys.list),
    }
    qc.setQueryData(reminderKeys.of(thing), next)
    qc.setQueryData<Reminder[]>(reminderKeys.list, (old) => {
      if (!next) return old?.filter((r) => !same(thing)(r))
      return old
        ?.map((r) => (same(thing)(r) ? { ...r, ...next } : r))
        .toSorted((a, b) => a.onDay.localeCompare(b.onDay))
    })
    return was
  }
  const putBack = (
    { thing }: { thing: Reminded },
    was: Awaited<ReturnType<typeof show>> | undefined,
  ) => {
    if (!was) return
    qc.setQueryData(reminderKeys.of(thing), was.of)
    qc.setQueryData(reminderKeys.list, was.list)
  }

  const set = useMutation({
    mutationFn: ({ thing, body }: { thing: Reminded; body: Set }) =>
      inTurn(turnOf(thing), () => setReminder(thing, body)),
    onMutate: ({ thing, body }) => show(thing, body),
    onError: (e, vars, was) => {
      // One chosen since is what shows, and a Retry would undo it.
      if (newerWaits(turnOf(vars.thing))) return
      putBack(vars, was)
      say.failed(() => set.mutate(vars), refusalText(e))
    },
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  const restore = useMutation({
    mutationFn: (was: Reminder) => inTurn(turnOf(was.object), () => restoreReminder(was)),
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  const dismiss = useMutation({
    mutationFn: ({ thing }: { thing: Reminded; undo?: Reminder }) =>
      inTurn(turnOf(thing), () => dismissReminder(thing)),
    onMutate: ({ thing }) => show(thing, null),
    onError: (e, vars, was) => {
      if (newerWaits(turnOf(vars.thing))) return
      putBack(vars, was)
      say.failed(() => dismiss.mutate(vars), refusalText(e))
    },
    onSuccess: (_, { undo }) => {
      if (undo)
        say.offer({
          said: 'Reminder dismissed',
          undo: () => restore.mutateAsync(undo),
        })
    },
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  /** False offline, when nothing is sent and the foot says why. */
  const online = () => {
    if (!isOffline()) return true
    say.failed(() => {}, OFFLINE_WHY)
    return false
  }

  return {
    /** Sets the thing's reminder, replacing the one it had. */
    set: (thing: Reminded, body: Set) => {
      if (!online()) return false
      set.mutate({ thing, body })
      return true
    },
    /** Takes it away; from a list, `undo` is the reminder to offer back. */
    dismiss: (thing: Reminded, undo?: Reminder) => {
      if (!online()) return false
      dismiss.mutate({ thing, ...(undo ? { undo } : {}) })
      return true
    },
  }
}
