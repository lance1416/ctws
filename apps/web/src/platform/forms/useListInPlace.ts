import { type Register, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { askBeforeGoing } from '../http/leaving'
import { useOnline } from '../http/online'
import { useUnsavedText } from '../ui/unsavedText'
import { type ListChange, withWritten, type Written } from './listChange'
import { itemKey, saveInList, writtenIn } from './listSaves'
import { forgetForm, formSeen, formShown, formsTurn, subscribeToForms } from './saves'
import { textsIn } from './textsIn'
import { useSlow, type ValueInPlace, whyNot } from './useValueInPlace'

export type ListInPlace<T extends { id: string }> = {
  /** As it reads: what the server has, with the changes that are on their way. */
  items: T[]
  /** Added and not saved: each is said in a row of its own. */
  unsaved: T[]
  /** Adds one, or changes the one of its id. */
  put: (item: T) => void
  remove: (item: T) => void
  /** Of the one of that id: how its last change went, and what its box opens on. */
  of: (id: string) => {
    saving: boolean
    start: T | null
    notSaved: ValueInPlace<Written<T>>['notSaved']
  }
}

/**
 * A list whose items are written one at a time, each saved at once as `useValueInPlace` saves one
 * value. Each is kept, sent and said on its own: of two changes neither takes the other's place,
 * whether the first is on its way or was refused. They are sent in the order they were made.
 */
export function useListInPlace<T extends { id: string }>({
  key,
  name,
  is,
  write,
  meta,
}: {
  /** Its own among all values and forms; each item's goes on from it. */
  key: string
  /** What it is a list of, as the foot names it: "Couldn’t save Priya". */
  name: string
  /** What the server has, as last read. */
  is: readonly T[]
  /** Sends one change, and shows it wherever else the list is read. */
  write: (change: ListChange<T>, going: boolean) => Promise<unknown>
  meta: NonNullable<Register['mutationMeta']>
}): ListInPlace<T> {
  const qc = useQueryClient()
  const online = useOnline()
  const { pathname, search, state: carried } = useLocation()
  useSyncExternalStore(subscribeToForms, formsTurn)
  const all = writtenIn(key, is)

  const seen = useRef(new Map<string, () => void>())
  useEffect(() => {
    for (const { key: k } of all)
      if (!seen.current.has(k)) {
        seen.current.set(
          k,
          formShown(k, () => {}),
        )
        formSeen(k, true)
      }
    for (const [k, stop] of seen.current)
      if (!all.some((w) => w.key === k)) {
        seen.current.delete(k)
        stop()
      }
    for (const w of all) if (w.isThere && !w.busy) forgetForm(w.key)
  })
  useEffect(() => {
    const shown = seen.current
    return () => {
      for (const stop of shown.values()) stop()
      shown.clear()
    }
  }, [key])

  const busy = all.filter((w) => w.busy)
  const left = all.filter((w) => !w.busy && !w.isThere)
  const isLeft = left.length > 0
  useEffect(() => (isLeft ? askBeforeGoing(() => true) : undefined), [isLeft])
  const slow = useSlow(busy.length > 0)
  useUnsavedText(() => {
    const texts = writtenIn(key, is).flatMap(({ value: { item, isGone } }) =>
      isGone
        ? []
        : textsIn(
            item,
            is.find((x) => x.id === item.id),
          ),
    )
    return texts.length > 0 ? texts : null
  })

  const save = (value: Written<T>) =>
    void saveInList(qc, key, value, {
      is,
      write,
      name,
      back: { to: `${pathname}${search}`, state: carried },
      meta,
    })
  const items = busy.reduce<T[]>((list, w) => withWritten(list, w.value), [...is])
  return {
    items,
    unsaved: left.flatMap(({ value }) =>
      value.isGone || items.some((x) => x.id === value.item.id) ? [] : [value.item],
    ),
    put: (item) => save({ item, isGone: false }),
    remove: (item) => save({ item, isGone: true }),
    of: (id) => {
      const k = itemKey(key, id)
      const failed = left.find((w) => w.key === k)
      const { why, canRetry } = whyNot(failed?.error ?? null, online)
      return {
        saving: slow && busy.some((w) => w.key === k),
        start: failed?.value.item ?? items.find((x) => x.id === id) ?? null,
        notSaved: failed
          ? {
              words: failed.value,
              why,
              offline: !online,
              onRetry: canRetry ? () => save(failed.value) : null,
              onClose: () => forgetForm(k),
            }
          : null,
      }
    },
  }
}
