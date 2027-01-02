import { type Register, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { askBeforeGoing } from '../http/leaving'
import { isOffline, offlineRefusal, useOnline } from '../http/online'
import { refusalText } from '../http/retry'
import { keptDraft } from '../ui/drafts'
import { useUnsavedText } from '../ui/unsavedText'
import { type FormSpec, sameJson } from './kept'
import {
  forgetForm,
  formSeen,
  formShown,
  formState,
  isSignedOut,
  type KeptForm,
  saveForm,
  subscribeToForms,
  unsavedValues,
} from './saves'
import { textsIn } from './textsIn'
import { formError } from './useKeptForm'

/** A save is said to be on its way only when it is slow. */
const SLOW_MS = 400

type Kept<V> = { value: V }
const VALUE: FormSpec<Kept<unknown>> = {
  fields: [{ label: '', keys: ['value'], says: () => '', at: '' }],
}

export type ValueInPlace<V> = {
  /** What to show: the one on its way, or what the server has. */
  shown: V
  /**
   * What its box opens on: the one last written, though it was not saved. What is written of several
   * things at once, or of a whole list, goes on from it and so keeps what was refused.
   */
  start: V
  /** What the server had when `start` was written: a long text's box hands it to `save`. */
  from: V
  /** On its way for long enough to say so: "Saving…" after the value. */
  saving: boolean
  /**
   * `going`: the page is, so the write must outlive it. `from`: what the server had when `next` was
   * begun, where that is not what it has now.
   */
  save: (next: V, going?: boolean, from?: V) => void
  /** What was written and is not saved, for `NotSaved` under the value. */
  notSaved: {
    words: V
    why: string | null
    /** Nothing was written: it was changed somewhere else too, and is shown as it is there. */
    elsewhere?: boolean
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
  read,
  isPicked = false,
  meta,
}: {
  /** Its own among all values and forms: `organisation:<id>:website`. */
  key: string
  /** What it is a value of, as the foot names it: "Couldn’t save Monzo". */
  name: string
  /** What the server has, as last read. */
  is: V
  /** Sends it, and shows it wherever else it is read. `was` is what the server had before it. */
  write: (next: V, going: boolean, was: V) => Promise<unknown>
  /**
   * A long text as it is now, null once what it is of is gone. Read before it is written: one
   * changed somewhere else since is not written over until the person has seen it.
   */
  read?: () => Promise<{ value: V } | null>
  /** Chosen from a list: refused, no text of anybody's is lost. */
  isPicked?: boolean
  meta: NonNullable<Register['mutationMeta']>
}): ValueInPlace<V> {
  const qc = useQueryClient()
  const online = useOnline()
  const { pathname, search, state: carried } = useLocation()
  const { busy, error, elsewhere } = useSyncExternalStore(subscribeToForms, () => formState(key))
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
  useUnsavedText(() => {
    const texts = isPicked ? [] : textsIn((unsavedValues(key) as Kept<V> | null)?.value, is)
    return texts.length > 0 ? texts : null
  })
  useEffect(() => (isLeft ? askBeforeGoing(() => true) : undefined), [isLeft])

  const saving = useSlow(busy)
  const there = elsewhere ? (elsewhere.now as Kept<V>) : null
  const from = left
    ? (there ?? keptDraft<KeptForm<Kept<V>>>(key)?.opened ?? { value: is }).value
    : is

  const save = (next: V, going = false, begun?: V) => {
    if (!busy && sameJson(next, is)) {
      if (written) forgetForm(key)
      return
    }
    const waits = formState(key).busy
    // Not saved for another reason, what was sent before is not on the server to go on from.
    const was = begun === undefined || (left && !there) ? from : begun
    void saveForm<Kept<V>, unknown>(qc, {
      key,
      name,
      back: { to: `${pathname}${search}`, state: carried },
      spec: read ? (VALUE as FormSpec<Kept<V>>) : null,
      values: { value: next },
      opened: { value: read ? was : is },
      // Nothing can be asked of a page that is going: what it last read is what there is.
      read:
        read &&
        (() =>
          going
            ? Promise.resolve({ value: is })
            : isOffline()
              ? Promise.reject(offlineRefusal())
              : read()),
      // Offline it is not shown anywhere first, to be taken back a moment later.
      write: ({ opened }) =>
        isOffline() ? Promise.reject(offlineRefusal()) : write(next, going, opened.value),
      stays: true,
      leave: going && !waits ? null : () => write(next, true, is),
      meta,
    })
  }

  const { why, canRetry } = whyNot(error, online)
  const shown = busy && written ? written.value : there ? there.value : is
  return {
    shown,
    start: left ? left.value : shown,
    from: left ? from : shown,
    saving,
    save,
    notSaved: left && {
      words: left.value,
      why,
      elsewhere: there !== null,
      offline: !online,
      onRetry: canRetry ? () => save(left.value) : null,
      onClose: () => forgetForm(key),
    },
  }
}

/** Whether it has been so for long enough to say it. */
export function useSlow(busy: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [busy])
  return slow
}

/** Why it is not saved, in words, and whether sending the same again could save it. */
export function whyNot(error: unknown, online: boolean): { why: string | null; canRetry: boolean } {
  const refused = error === null ? null : refusalText(error)
  if (!online) return { why: null, canRetry: true }
  if (isSignedOut(error)) return { why: formError(error), canRetry: true }
  return { why: refused, canRetry: refused === null }
}
