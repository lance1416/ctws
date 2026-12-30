import type { ValueInPlace } from '../../../platform/forms/useValueInPlace'

type Item = { id: string }

/** One change to a list, sent alone, so what is done to the others meanwhile holds. */
export type ListChange<T extends Item> =
  | { do: 'add'; item: T; at?: number }
  | { do: 'set'; item: T; was: T }
  | { do: 'remove'; item: T; at: number }

/** A list as it reads, with the change to it that is on its way. */
export type Listed<T extends Item> = { items: T[]; change: ListChange<T> | null }

export const added = <T extends Item>(items: readonly T[], item: T): Listed<T> => ({
  items: [...items, item],
  change: { do: 'add', item },
})

/** With null it is taken out. */
export function changed<T extends Item>(items: readonly T[], was: T, next: T | null): Listed<T> {
  const at = items.findIndex((x) => x.id === was.id)
  return next === null
    ? { items: items.filter((_, i) => i !== at), change: { do: 'remove', item: was, at } }
    : { items: items.map((x, i) => (i === at ? next : x)), change: { do: 'set', item: next, was } }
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
export const listSaid =
  <T extends Item>(nameOf: (item: T) => string) =>
  (_: Listed<T>, { change }: Listed<T>) =>
    change ? `${nameOf(change.item)} ${DONE[change.do]}` : ''

/** Of a list, what is said at one of them, or, with null, where another is added. */
export function saidAt<T extends Item>(
  { shown, saving, notSaved }: ValueInPlace<Listed<T>>,
  id: string | null,
  words: (item: T) => string,
) {
  const mine = (change: ListChange<T> | null | undefined) =>
    change != null &&
    (id === null ? !shown.items.some((x) => x.id === change.item.id) : change.item.id === id)
  const failed = notSaved?.words.change
  return {
    saving: saving && mine(shown.change),
    notSaved:
      notSaved && failed && mine(failed)
        ? {
            ...notSaved,
            words: failed.do === 'remove' ? `${words(failed.item)} removed` : words(failed.item),
          }
        : null,
  }
}
