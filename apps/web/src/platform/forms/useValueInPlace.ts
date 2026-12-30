import { type Register, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { askBeforeGoing } from '../http/leaving'
import { isOffline, offlineRefusal, useOnline } from '../http/online'
import { refusalText } from '../http/retry'
import { sameJson } from './kept'
import {
  forgetForm,
  formSeen,
  formShown,
  formState,
  isSignedOut,
  saveForm,
  subscribeToForms,
  unsavedValues,
} from './saves'
import { formError } from './useKeptForm'

/** A save is said to be on its way only when it is slow. */
const SLOW_MS = 400

type Kept<V> = { value: V }

export type ValueInPlace<V> = {
  /** What to show: the one on its way, or what the server has. */
  shown: V
  /** On its way for long enough to say so: "Saving…" after the value. */
  saving: boolean
  /** `going`: the page is, so the write must outlive it. */
  save: (next: V, going?: boolean) => void
  /** What was written and is not saved, for `NotSaved` under the value. */
  notSaved: {
    words: V
    why: string | null
    offline: boolean
    onRetry: (() => void) | null
    onClose: () => void
  } | null
}

/**
 * One value written where it is read, saved at once. One that is not saved goes back to what the
 * server has, and what was written stays beside it to be sent again by hand: never by itself. The
 * page left, the foot says so, and it is there again on return.
 */
export function useValueInPlace<V>({
  key,
  name,
  is,
  write,
  meta,
}: {
  /** Its own among all values and forms: `organisation:<id>:website`. */
  key: string
  /** What it is a value of, as the foot names it: "Couldn’t save Monzo". */
  name: string
  /** What the server has, as last read. */
  is: V
  /** Sends it, and shows it wherever else it is read. */
  write: (next: V, going: boolean) => Promise<unknown>
  meta: NonNullable<Register['mutationMeta']>
}): ValueInPlace<V> {
  const qc = useQueryClient()
  const online = useOnline()
  const { pathname, search, state: carried } = useLocation()
  const { busy, error } = useSyncExternalStore(subscribeToForms, () => formState(key))
  const written = useSyncExternalStore(subscribeToForms, () => unsavedValues(key) as Kept<V> | null)
  useEffect(() => formShown(key, () => {}), [key])
  useEffect(() => formSeen(key, true), [key])

  // Saved after all, as by the page that was reloaded, or written so elsewhere.
  const isThere = written !== null && !busy && sameJson(written.value, is)
  useEffect(() => {
    if (isThere) forgetForm(key)
  }, [isThere, key])
  const left = written !== null && !busy && !isThere ? written : null
  const isLeft = left !== null
  useEffect(() => (isLeft ? askBeforeGoing(() => true) : undefined), [isLeft])

  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => setSaving(true), SLOW_MS)
    return () => {
      clearTimeout(timer)
      setSaving(false)
    }
  }, [busy])

  const save = (next: V, going = false) => {
    if (!busy && sameJson(next, is)) {
      if (written) forgetForm(key)
      return
    }
    const waits = formState(key).busy
    void saveForm<Kept<V>, unknown>(qc, {
      key,
      name,
      back: { to: `${pathname}${search}`, state: carried },
      spec: null,
      values: { value: next },
      opened: { value: is },
      // Offline it is not shown anywhere first, to be taken back a moment later.
      write: () => (isOffline() ? Promise.reject(offlineRefusal()) : write(next, going)),
      stays: true,
      leave: going && !waits ? null : () => write(next, true),
      meta,
    })
  }

  const refused = error === null ? null : refusalText(error)
  return {
    shown: busy && written ? written.value : is,
    saving,
    save,
    notSaved: left && {
      words: left.value,
      why: !online ? null : isSignedOut(error) ? formError(error) : refused,
      offline: !online,
      onRetry: refused === null || isSignedOut(error) || !online ? () => save(left.value) : null,
      onClose: () => forgetForm(key),
    },
  }
}
