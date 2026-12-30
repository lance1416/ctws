import type { ObjectType } from '@ctws/contracts'
import { type QueryKey, useMutation } from '@tanstack/react-query'
import {
  changeSaid,
  type ListChange,
  reversed,
  withDifference,
} from '../../platform/forms/listChange'
import { type ListInPlace, useListInPlace } from '../../platform/forms/useListInPlace'
import { useValueInPlace, type ValueInPlace } from '../../platform/forms/useValueInPlace'
import { inTurn } from '../../platform/http/inTurn'
import { useUndo } from '../../platform/ui/undo'
import type { Subject } from '../layout/subject'

/**
 * One value of a thing, changed where it is read, saved at once, and said at the foot with Undo.
 * What was written and not saved is kept under the thing's own key, and let go as it is deleted.
 */
export function useThingValue<V>({
  thing,
  id,
  is,
  says,
  send,
  undo = (was) => send(was, {}),
  read,
  changes = [],
  awaits,
}: {
  thing: Subject
  /** Its own among the thing's values: `website`. */
  id: string
  is: V
  /** The foot's words once it is saved. */
  says: (was: V, next: V) => string
  /** Writes it, and shows it in what is read already. `keepalive`: the page is going. */
  send: (next: V, init: { keepalive?: true }) => Promise<unknown>
  /** Takes a change back, where that is more than sending what it was. */
  undo?: (was: V, next: V) => Promise<unknown>
  /** A long text as it is now: `useValueInPlace`. */
  read?: Parameters<typeof useValueInPlace<V>>[0]['read']
  /** The kinds a change of it is seen on, besides the thing's own. */
  changes?: readonly ObjectType[]
  /** The reads that show it, waited for before it is no longer said to be on its way. */
  awaits: readonly QueryKey[]
}): ValueInPlace<V> {
  const say = useUndo()
  const meta = { changes: [thing.type, ...changes], awaits }
  const takeBack = useMutation({
    mutationFn: ({ was, next }: { was: V; next: V }) => undo(was, next),
    meta: { changes: meta.changes, awaits, ownsError: true },
  })
  return useValueInPlace<V>({
    key: `${thing.type}:${thing.id}:${id}`,
    name: thing.title,
    is,
    ...(read ? { read } : {}),
    write: async (next, going, was) => {
      await send(next, going ? { keepalive: true } : {})
      say.offer({ said: says(was, next), undo: () => takeBack.mutateAsync({ was, next }) })
    },
    meta,
  })
}

/**
 * A value that is several, picked and saved as one: who is on a message. Its Undo takes back its
 * own change alone, from what they are by then: one made after it stays.
 */
export function useThingSet<T>({
  readNow,
  send,
  keyOf,
  ...value
}: Omit<Parameters<typeof useThingValue<T[]>>[0], 'undo' | 'read'> & {
  /** What the server has of them now. */
  readNow: () => Promise<readonly T[]>
  /** What tells two of them apart, where that is not they themselves. */
  keyOf?: (item: T) => unknown
}): ValueInPlace<T[]> {
  const turn = `${value.thing.type}:${value.thing.id}:${value.id}`
  return useThingValue<T[]>({
    ...value,
    // A page that is going cannot wait.
    send: (all, how) => (how.keepalive ? send(all, how) : inTurn(turn, () => send(all, how))),
    undo: (was, next) =>
      inTurn(turn, async () => send(withDifference(await readNow(), next, was, keyOf), {})),
  })
}

/** A list of a thing's, each of it changed where it is read as a value of its own, with Undo. */
export function useThingList<T extends { id: string }>({
  thing,
  id,
  is,
  nameOf,
  send,
  changes = [],
  awaits,
}: Pick<Parameters<typeof useThingValue>[0], 'thing' | 'id' | 'changes' | 'awaits'> & {
  is: readonly T[]
  /** What the foot calls one of them: "Work email". */
  nameOf: (item: T) => string
  /** Sends one change, and shows it in what is read already. `keepalive`: the page is going. */
  send: (change: ListChange<T>, init: { keepalive?: true }) => Promise<unknown>
}): ListInPlace<T> {
  const say = useUndo()
  const meta = { changes: [thing.type, ...changes], awaits }
  const takeBack = useMutation({
    mutationFn: (change: ListChange<T>) => send(reversed(change), {}),
    meta: { changes: meta.changes, awaits, ownsError: true },
  })
  return useListInPlace<T>({
    key: `${thing.type}:${thing.id}:${id}`,
    name: thing.title,
    is,
    write: async (change, going) => {
      await send(change, going ? { keepalive: true } : {})
      say.offer({
        said: changeSaid(change, nameOf(change.item)),
        undo: () => takeBack.mutateAsync(change),
      })
    },
    meta,
  })
}

/** What is typed in a box, as it is saved: nothing is none. */
export const textOrNone = (typed: string): string | null =>
  typed.trim() === '' ? null : typed.trim()

/** What not saving a value left, its value in words. */
export const inWords = <V>(value: ValueInPlace<V>, say: (v: V) => string) =>
  value.notSaved && { ...value.notSaved, words: say(value.notSaved.words) }

/** "Website added", "Website changed", "Website removed". */
export const saidOf = (label: string) => (was: string | null, next: string | null) =>
  `${label} ${next === null ? 'removed' : was === null ? 'added' : 'changed'}`

/** Of one of a list, what its row says of its last change. */
export function changeInWords<T extends { id: string }>(
  { notSaved, saving }: ReturnType<ListInPlace<T>['of']>,
  say: (item: T) => string,
) {
  const words = notSaved && say(notSaved.words.item)
  return {
    saving,
    notSaved: notSaved && {
      ...notSaved,
      words: notSaved.words.isGone ? `${words} removed` : words!,
    },
  }
}
