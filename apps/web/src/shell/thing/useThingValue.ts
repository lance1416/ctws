import type { ObjectType } from '@ctws/contracts'
import { type QueryKey, useMutation } from '@tanstack/react-query'
import { useValueInPlace, type ValueInPlace } from '../../platform/forms/useValueInPlace'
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
  changes = [],
  awaits,
}: {
  thing: Subject
  /** Its own among the thing's values: `website`. */
  id: string
  is: V
  /** The foot's words once it is saved. */
  says: (was: V, next: V) => string
  /**
   * Writes it, and shows it in what is read already. `keepalive`: the page is going. `undone`: what
   * is taken back, for a value of which only the change is sent.
   */
  send: (next: V, init: { keepalive?: true }, undone?: V) => Promise<unknown>
  /** The kinds a change of it is seen on, besides the thing's own. */
  changes?: readonly ObjectType[]
  /** The reads that show it, waited for before it is no longer said to be on its way. */
  awaits: readonly QueryKey[]
}): ValueInPlace<V> {
  const say = useUndo()
  const meta = { changes: [thing.type, ...changes], awaits }
  const takeBack = useMutation({
    mutationFn: ({ was, undone }: { was: V; undone: V }) => send(was, {}, undone),
    meta: { changes: meta.changes, awaits, ownsError: true },
  })
  return useValueInPlace<V>({
    key: `${thing.type}:${thing.id}:${id}`,
    name: thing.title,
    is,
    write: async (next, going) => {
      await send(next, going ? { keepalive: true } : {})
      say.offer({
        said: says(is, next),
        undo: () => takeBack.mutateAsync({ was: is, undone: next }),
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
