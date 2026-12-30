type Item = { id: string }

/** One change to a list, sent alone, so what is done to the others meanwhile holds. */
export type ListChange<T extends Item> =
  | { do: 'add'; item: T; at?: number }
  | { do: 'set'; item: T; was: T }
  | { do: 'remove'; item: T; at: number }

/** What was written of one of a list: it as it should be, or that it should go. */
export type Written<T extends Item> = { item: T; isGone: boolean }

/** The list with that done to it. */
export function withWritten<T extends Item>(
  items: readonly T[],
  { item, isGone }: Written<T>,
): T[] {
  if (isGone) return items.filter((x) => x.id !== item.id)
  const isThere = items.some((x) => x.id === item.id)
  return isThere ? items.map((x) => (x.id === item.id ? item : x)) : [...items, item]
}

/**
 * What to send for it, from what the server has of it; null when there is nothing to do. `at` is
 * where one that goes was.
 */
export function changeFor<T extends Item>(
  { item, isGone }: Written<T>,
  was: T | null,
  at: number,
): ListChange<T> | null {
  if (isGone) return was && { do: 'remove', item: was, at }
  return was ? { do: 'set', item, was } : { do: 'add', item }
}

/** What takes a change back. */
export function reversed<T extends Item>(change: ListChange<T>): ListChange<T> {
  switch (change.do) {
    case 'add':
      return { do: 'remove', item: change.item, at: 0 }
    case 'set':
      return { do: 'set', item: change.was, was: change.item }
    case 'remove':
      return { do: 'add', item: change.item, at: change.at }
  }
}

const DONE = { add: 'added', set: 'changed', remove: 'removed' } as const

/** "Job added", "Work email changed". */
export const changeSaid = <T extends Item>(change: ListChange<T>, name: string) =>
  `${name} ${DONE[change.do]}`

/**
 * The list as it is now with what differs from `was` to `next` done to it: what another change put
 * in or took out stays so.
 */
export function withDifference<T>(
  now: readonly T[],
  was: readonly T[],
  next: readonly T[],
  keyOf: (item: T) => unknown = (item) => item,
): T[] {
  const [before, after] = [was, next].map((list) => new Set(list.map(keyOf)))
  const list = now.filter((x) => after!.has(keyOf(x)) || !before!.has(keyOf(x)))
  const at = (x: T) => list.findIndex((y) => keyOf(y) === keyOf(x))
  // Each goes in before the first that stood behind it and is there, else at the end; from the
  // last, so that two that stood together stay so.
  next.toReversed().forEach((x) => {
    if (before!.has(keyOf(x)) || at(x) >= 0) return
    const behind = next.slice(next.indexOf(x) + 1).find((y) => at(y) >= 0)
    list.splice(behind === undefined ? list.length : at(behind), 0, x)
  })
  return list
}
