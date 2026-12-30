import type { QueryClient } from '@tanstack/react-query'
import { inTurn } from '../http/inTurn'
import { isOffline, offlineRefusal } from '../http/online'
import { sameJson } from './kept'
import { changeFor, type ListChange, type Written } from './listChange'
import {
  forgetForm,
  type FormSave,
  formState,
  saveForm,
  unsavedUnder,
  unsavedValues,
} from './saves'

type Kept<T extends { id: string }> = { value: Written<T> | null }

/** Of a list, each of its items has a key of its own: no change of one takes another's place. */
export const itemKey = (list: string, id: string) => `${list}:${id}`

const isSaved = <T extends { id: string }>(is: readonly T[], { item, isGone }: Written<T>) => {
  const there = is.find((x) => x.id === item.id)
  return isGone ? there === undefined : there !== undefined && sameJson(there, item)
}

/** What is written of a list and not known to be saved, in the order it was written. */
export const writtenIn = <T extends { id: string }>(list: string, is: readonly T[]) =>
  unsavedUnder(list).flatMap((key) => {
    const { value } = unsavedValues(key) as Kept<T>
    if (!value) return []
    // Saved after all, as by the page that was reloaded, or written so elsewhere.
    return [{ key, value, isThere: isSaved(is, value), ...formState(key) }]
  })

/**
 * Saves one change to a list, after those of it that were made before. What is sent is worked out
 * as its turn comes: one changed while it is being added is changed, or added if that failed.
 */
export async function saveInList<T extends { id: string }>(
  qc: QueryClient,
  list: string,
  value: Written<T>,
  {
    is,
    write,
    ...form
  }: Pick<FormSave<Kept<T>, unknown>, 'name' | 'back' | 'meta'> & {
    /** What the server has, as last read. */
    is: readonly T[]
    write: (change: ListChange<T>, going: boolean) => Promise<unknown>
  },
): Promise<void> {
  const key = itemKey(list, value.item.id)
  if (!formState(key).busy && isSaved(is, value)) return forgetForm(key)
  const at = is.findIndex((x) => x.id === value.item.id)
  const opened = at < 0 ? null : { item: is[at]!, isGone: false }
  const send = async (was: Written<T> | null, going: boolean) => {
    const change = changeFor(value, was && !was.isGone ? was.item : null, at)
    if (change) await write(change, going)
  }
  return saveForm<Kept<T>, unknown>(qc, {
    ...form,
    key,
    spec: null,
    values: { value },
    opened: { value: opened },
    // Offline it is not shown anywhere first, to be taken back a moment later.
    write: ({ opened: was }) =>
      isOffline() ? Promise.reject(offlineRefusal()) : inTurn(list, () => send(was.value, false)),
    stays: true,
    leave: () => send(opened, true),
  })
}
