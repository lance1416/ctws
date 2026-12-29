import { useMutation, useQueryClient } from '@tanstack/react-query'
import { inTurn, newerWaits } from '../../platform/http/inTurn'
import { isOffline, OFFLINE_WHY } from '../../platform/http/online'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import {
  dismissReminder,
  reminderKeys,
  setReminder,
  type Reminded,
  type Reminder,
  type Set,
} from './api'

const turnOf = (thing: Reminded) => `reminder:${thing.type}:${thing.id}`
const same = (a: Reminded) => (r: Reminder) => r.object.type === a.type && r.object.id === a.id

/**
 * Setting, moving and taking away a reminder. Each shows at once and is put back if the server
 * refuses; offline nothing moves and the foot says why. Only Dismiss in Today's block is offered
 * back: the rest is undone by doing it again.
 */
export function useReminderWrites() {
  const qc = useQueryClient()
  const say = useUndo()

  /** The thing's reminder and Today's rows as they will be, and what they were. */
  const show = async (thing: Reminded, next: Set | null, today: string) => {
    await qc.cancelQueries({ queryKey: reminderKeys.all })
    const was = {
      of: qc.getQueryData<Set | null>(reminderKeys.of(thing)),
      due: qc.getQueryData<Reminder[]>(reminderKeys.due(today)),
    }
    qc.setQueryData(reminderKeys.of(thing), next)
    qc.setQueryData<Reminder[]>(reminderKeys.due(today), (old) => {
      if (!old) return old
      // A day still to come leaves the block; today's stays, with what it now says.
      if (!next || next.onDay > today) return old.filter((r) => !same(thing)(r))
      return old.map((r) => (same(thing)(r) ? { ...r, ...next } : r))
    })
    return was
  }
  const putBack = (
    { thing, today }: { thing: Reminded; today: string },
    was: Awaited<ReturnType<typeof show>> | undefined,
  ) => {
    if (!was) return
    qc.setQueryData(reminderKeys.of(thing), was.of)
    qc.setQueryData(reminderKeys.due(today), was.due)
  }

  const set = useMutation({
    mutationFn: ({ thing, body }: { thing: Reminded; body: Set; today: string }) =>
      inTurn(turnOf(thing), () => setReminder(thing, body)),
    onMutate: ({ thing, body, today }) => show(thing, body, today),
    onError: (e, vars, was) => {
      // One chosen since is what shows, and a Retry would undo it.
      if (newerWaits(turnOf(vars.thing))) return
      putBack(vars, was)
      say.failed(() => set.mutate(vars), refusalText(e))
    },
    meta: { changes: [], awaits: [reminderKeys.all], ownsError: true },
  })

  const dismiss = useMutation({
    mutationFn: ({ thing }: { thing: Reminded; today: string; undo?: Reminder }) =>
      inTurn(turnOf(thing), () => dismissReminder(thing)),
    onMutate: ({ thing, today }) => show(thing, null, today),
    onError: (e, vars, was) => {
      if (newerWaits(turnOf(vars.thing))) return
      putBack(vars, was)
      say.failed(() => dismiss.mutate(vars), refusalText(e))
    },
    onSuccess: (_, { thing, today, undo }) => {
      if (undo)
        say.offer({
          said: 'Reminder dismissed',
          undo: () => set.mutateAsync({ thing, body: { onDay: undo.onDay, why: undo.why }, today }),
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
    set: (thing: Reminded, body: Set, today: string) => {
      if (!online()) return false
      set.mutate({ thing, body, today })
      return true
    },
    /** Takes it away; from Today's block, `undo` is the reminder to offer back. */
    dismiss: (thing: Reminded, today: string, undo?: Reminder) => {
      if (!online()) return false
      dismiss.mutate({ thing, today, ...(undo ? { undo } : {}) })
      return true
    },
  }
}
