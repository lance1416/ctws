import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { useAccessEnded } from '../http/access'
import { ApiError, isSignedOut, OutdatedPageError, problemText } from '../http/api'
import { NoAnswerError } from '../http/online'
import { useOutOfTeam } from '../http/outOfTeam'
import { refusalText } from '../http/retry'
import { draftsTurn, keptDraft } from '../ui/drafts'
import { useUnsavedGuard, type UnsavedGuard } from '../ui/unsavedGuard'
import { useUnsavedText } from '../ui/unsavedText'
import { differing, type FormSpec, partOf, rebase } from './kept'
import {
  forgetForm,
  formSeen,
  formShown,
  type FormSave,
  formState,
  keepForm,
  type KeptForm,
  saveForm,
  startOver,
  subscribeToForms,
  type WayBack,
} from './saves'

/** What a form opens on: what was typed in it before, or the thing as it is. */
export type OpenedForm<V> = { key: string; values: V; opened: V }

/**
 * What the form of this key opens on. `current` is the thing as it is, or the empty form;
 * `typed`, what a new one is asked for with, which counts as written. What was kept of it, by a
 * reload, a save that failed or a session that ended, is taken up again.
 */
export function useOpenedForm<V extends object>(
  key: string,
  current: V,
  { spec = null, typed }: { spec?: FormSpec<V> | null; typed?: Partial<V> | null } = {},
): OpenedForm<V> {
  const [form] = useState((): OpenedForm<V> => {
    const stored = keptDraft<KeptForm<V> | { draft: V; opened: V } | V>(key)
    // Before v0.34.7 a message's draft was named so, and any other was the words alone.
    const kept =
      stored && 'draft' in stored ? { values: stored.draft, opened: stored.opened } : stored
    if (!kept) return { key, values: { ...current, ...typed }, opened: current }
    if (!('values' in kept)) return { key, values: { ...current, ...kept }, opened: current }
    return { key, ...(spec ? rebase(spec, kept, current) : { ...kept, opened: current }) }
  })
  return form
}

export type FormSaving<V extends object = object> = {
  busy: boolean
  /** What its values were changed from. */
  opened: V
  /** Why the last save failed, in words; null when it did not. */
  error: string | null
  /** Whether the same words, sent again, may be saved. */
  again: boolean
  /** Written on, and not on its way: what leaving would lose. */
  unsaved: boolean
  /** `also`: what was settled as it was sent, not yet in the form's values. */
  send(also?: Partial<V>): void
  /** Lets the words go. */
  forget: () => void
  /** Saved, the form stays for the next one. */
  startOver: () => void
  /** The fields changed elsewhere too, and what takes one of them as it is there. */
  elsewhere: { fields: { label: string; says: string; at: string; take: () => void }[] } | null
}

/**
 * Why a form's save failed: that the server cannot be reached, or what it said of it. A fault it
 * says nothing of, or one of this page's own, is only that trying again may do.
 */
export function formError(error: unknown): string | null {
  if (error === null) return null
  if (isSignedOut(error)) return 'Your session ended. Sign in to continue.'
  const said =
    error instanceof ApiError
      ? error.status !== 500 || error.detail !== undefined
      : error instanceof NoAnswerError || error instanceof OutdatedPageError
  return (said && problemText(error)) || 'Couldn’t save. Try again.'
}

/**
 * Keeps what is typed in a form and saves it, for every form that has a Save. The words outlive
 * the page, a reload and the session; the save goes on when the page is left, and `saved` is
 * called only while the form is still on screen, so nobody is taken from where they went.
 */
export function useFormSave<V extends object, S>(
  form: OpenedForm<V>,
  how: {
    values: V
    /** Whether anything was written, for a form without fields to compare. */
    dirty?: boolean
    /** Puts values in the form: a field taken as it is elsewhere. */
    set?: (part: Partial<V>) => void
    saved: (saved: S) => void
    /** Mounted but put away (Capture's box closed), it does not say itself how a save went. */
    seen?: boolean
    /** What is written in it, where it can be put away with its fields. */
    text?: string
    /** The way back to it; its page unless said. */
    back?: WayBack
    spec?: FormSpec<V> | null
  } & Pick<FormSave<V, S>, 'name' | 'read' | 'write' | 'meta'>,
): FormSaving<V> {
  const { key } = form
  const { values, spec = null } = how
  const qc = useQueryClient()
  const { pathname, search, state: carried } = useLocation()
  const [opened, setOpened] = useState(form.opened)
  const isOut = useOutOfTeam() !== null
  const hasEnded = useAccessEnded()
  const state = useSyncExternalStore(subscribeToForms, () => formState(key))
  // A field taken as it is elsewhere is asked about no more.
  const [taken, setTaken] = useState<{ of: object | null; labels: string[] }>({
    of: null,
    labels: [],
  })
  const dirty = spec ? differing(spec, values, opened).length > 0 : how.dirty === true

  // Also on its way: refused, it is in the form as before.
  useUnsavedText(() =>
    dirty && !formState(key).done ? (how.text === undefined ? [] : [how.text]) : null,
  )
  const saved = useEffectEvent((what: S) => {
    // Drawn with nothing left to lose first, so the leave guard lets the page go.
    flushSync(() => {})
    how.saved(what)
  })
  const seen = how.seen ?? true
  useEffect(() => formShown<S>(key, (what) => saved(what)), [key])
  useEffect(() => formSeen(key, seen), [key, seen])
  // Signed out under the form, or someone else in: what it still shows is not theirs to keep.
  const [turn] = useState(draftsTurn)
  useEffect(() => {
    if (!state.done && turn === draftsTurn())
      keepForm(key, dirty || state.busy ? { values, opened } : null)
  })

  const there = state.elsewhere
  const gone = taken.of === there ? taken.labels : []
  const left = (spec?.fields ?? []).filter(
    (f) => there?.labels.includes(f.label) && !gone.includes(f.label),
  )
  return {
    busy: state.busy,
    opened,
    // Then a line that stands says so, and what can be done.
    error: isOut || hasEnded ? null : formError(state.error),
    again: state.error !== null && !isSignedOut(state.error) && refusalText(state.error) === null,
    unsaved: dirty && !state.busy && !state.done,
    send: (also) => {
      if (state.busy) return
      void saveForm(qc, {
        key,
        name: how.name,
        back: how.back ?? { to: `${pathname}${search}`, state: carried },
        spec,
        values: { ...values, ...also },
        opened,
        read: how.read,
        write: how.write,
        meta: how.meta,
      })
    },
    forget: () => forgetForm(key),
    startOver: () => startOver(key),
    elsewhere:
      there && left.length > 0
        ? {
            fields: left.map((f) => ({
              label: f.label,
              at: f.at,
              says: f.says(there.now as V),
              take: () => {
                const part = partOf(there.now as V, f)
                how.set?.(part)
                setOpened((was) => ({ ...was, ...part }))
                setTaken({ of: there, labels: [...gone, f.label] })
              },
            })),
          }
        : null,
  }
}

/** The leave guard of a form with a page of its own: Discard lets go of what was kept too. */
export function useFormGuard(form: Pick<FormSaving, 'unsaved' | 'forget'>): UnsavedGuard {
  const guard = useUnsavedGuard(form.unsaved)
  return {
    ...guard,
    discard: () => {
      form.forget()
      guard.discard()
    },
  }
}
