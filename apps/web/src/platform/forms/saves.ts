import type { QueryClient, Register } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { AccessEndedError } from '../http/access'
import { ApiError, isOtherAccount, isSignedOut, problemText } from '../http/api'
import { isClosed } from '../http/outOfTeam'
import { newUuid } from '../http/saveEditor'
import { draftKeys, forgetDraft, heldForAccount, isOf, keepDraft, keptDraft } from '../ui/drafts'
import { holdsText } from '../ui/unsavedText'
import { changedElsewhere, type FormField, type FormSpec, partOf } from './kept'
import { textsIn } from './textsIn'

/** A form's words as the tab keeps them, until they are saved, discarded or signed out. */
export type KeptForm<V> = {
  values: V
  /** What each field was changed from. */
  opened: V
  /** What Create has asked to be made, each by the id it was asked under. */
  ids?: Record<string, string>
}

/** The way back to a form: its page, the dialog drawn again, or what opens it over any page. */
export type WayBack =
  | { to: string; state?: unknown }
  | { draw: (close: () => void) => ReactElement }
  | { open: () => void }

/**
 * Makes one thing of a form's save, at most once however often the form is sent: `what` tells it
 * from the form's others. Asked for before, it may be there already, so it is changed to what the
 * form says now.
 */
export type MakeOnce = <M>(
  what: string,
  create: (id: string) => Promise<M>,
  change?: (made: M) => Promise<M>,
) => Promise<M>

export type FormState = {
  busy: boolean
  error: unknown
  /** The fields also changed elsewhere, and what they are there. */
  elsewhere: { labels: string[]; now: object } | null
  /** Saved: there is nothing left to keep or to ask about. */
  done: boolean
}
const IDLE: FormState = { busy: false, error: null, elsewhere: null, done: false }

type Held = {
  state: FormState
  /** As `KeptForm.ids`: here too, for a browser that keeps no drafts. */
  ids: Record<string, string>
  /** What was last sent and is not saved: what a value written in place says of itself. */
  values: unknown
  /** What those were changed from. */
  opened: unknown
  /** A value written in place: whether it is picked from a list, and so no text of anybody's. */
  inPlace: { isPicked: boolean } | null
  /** Written while a save was on its way: sent after it, as a change of what that one left. */
  next: ((left: unknown) => Promise<void>) | null
  /** Sends what was last written, on its way or waiting its turn, so that it outlives the page. */
  leave: (() => Promise<unknown>) | null
  /** The server has it: nothing of it is kept while the page's lists catch up. */
  landed: boolean
  /** What was shown of the fields changed elsewhere. */
  seen: object | null
  /** Called with what was saved, while the form is on screen. */
  onScreen: ((saved: never) => void) | null
  /** Mounted, but put away: how a save went is not seen there. */
  away: boolean
  /** The save last asked for: what the foot would say of it. */
  asked: { name: string; back: WayBack } | null
  /** Failed where the form was not on screen to say so, and not said since. */
  failed: { name: string; back: WayBack; at: number; why: string | null } | null
  /** What was said of its failure was closed, and nothing has shown it since. */
  dismissed: boolean
}

/** Refused because a session had ended, that of CTWS or the one in front of it. */
const hasSessionEnded = (error: unknown) => isSignedOut(error) || error instanceof AccessEndedError

const held = new Map<string, Held>()
const listeners = new Set<() => void>()
let count = 0
let turn = 0
let failures: readonly { key: string; name: string; back: WayBack; why: string | null }[] = []

function changed(): void {
  turn++
  failures = [...held]
    .flatMap(([key, h]) => (h.failed ? [{ key, ...h.failed }] : []))
    .sort((a, b) => b.at - a.at)
  for (const listener of listeners) listener()
}

/** Another number after each change of any of them. */
export const formsTurn = () => turn

export const subscribeToForms = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

// A save on its way then is another account's: how it ends is not said to this one.
heldForAccount(() => {
  held.clear()
  changed()
})

const of = (key: string): Held => {
  const there = held.get(key)
  if (there) return there
  const kept = keptDraft<KeptForm<unknown>>(key)
  const made: Held = {
    state: IDLE,
    values: kept?.values ?? null,
    opened: kept?.opened ?? null,
    inPlace: null,
    next: null,
    leave: null,
    landed: false,
    ids: kept?.ids ?? {},
    seen: null,
    onScreen: null,
    away: false,
    asked: null,
    failed: null,
    dismissed: false,
  }
  held.set(key, made)
  return made
}

export const formState = (key: string): FormState => held.get(key)?.state ?? IDLE

/** What was sent of it, or kept by the tab, and is not saved; null when nothing is. */
export const unsavedValues = (key: string): unknown => of(key).values

/** The keys that go on from `whose` and hold what is written and not saved, in the order written. */
export const unsavedUnder = (whose: string): string[] => {
  const keys = [...held.keys(), ...draftKeys(whose)].filter((k) => k.startsWith(`${whose}:`))
  return [...new Set(keys)].filter((k) => unsavedValues(k) !== null)
}

/** Keeps a form's words for the tab, with the ids of what it has asked to be made. */
export function keepForm<V>(key: string, words: { values: V; opened: V } | null): void {
  const h = held.get(key)
  if (h?.landed) return
  // Emptied, or as it was again: what is written next is another thing.
  if (h && !words) h.ids = {}
  const ids = h?.ids ?? {}
  const hasAsked = Object.keys(ids).length > 0
  keepDraft(key, words && (hasAsked ? { ...words, ids } : words))
}

/** The forms that could not be saved, out of sight of whoever pressed Save; the newest first. */
export const failedForms = () => failures

/** Closes what is said of them; the words stay kept, for when their page is opened again. */
export function dismissFailedForms(): void {
  for (const h of held.values()) if (h.failed) Object.assign(h, { failed: null, dismissed: true })
  changed()
}

/** A form mounted is seen, unless it is put away: what is said of its failure goes once it is. */
export function formSeen(key: string, seen: boolean): void {
  const h = of(key)
  h.away = !seen
  if (seen) h.dismissed = false
  if (!seen || !h.failed) return
  h.failed = null
  // The session it ended with is over: they are in again.
  if (hasSessionEnded(h.state.error)) h.state = IDLE
  changed()
}

/**
 * The form is mounted, and hears that it was saved. `inPlace`: it is a value written in place.
 * Returns what stops that.
 */
export function formShown<S>(
  key: string,
  onSaved: (saved: S) => void,
  inPlace: Held['inPlace'] = null,
): () => void {
  const h = of(key)
  h.inPlace = inPlace
  const mine = onSaved as (saved: never) => void
  h.onScreen = mine
  return () => {
    if (h.onScreen !== mine) return
    h.onScreen = null
    // The session ended with it: said once they are in again. A value that said here that it is not
    // saved says it at the foot from now on.
    const isStillSaid = h.inPlace && !h.state.busy && h.values !== null
    if (h.asked && (hasSessionEnded(h.state.error) || isStillSaid)) {
      const { name, back } = h.asked
      h.failed = { name, back, at: ++count, why: null }
      return changed()
    }
    // Any other failure was seen; still on its way, its end is said at the foot.
    if (h.state.busy || held.get(key) !== h) return
    held.delete(key)
    if (h.landed) changed()
  }
}

/** Lets a form's words go. A save still on its way is no longer the form's: its end is not said. */
export function forgetForm(key: string): void {
  forgetDraft(key)
  const onScreen = held.get(key)?.onScreen
  held.delete(key)
  // Still drawn for a moment, it must not keep them again.
  if (onScreen) Object.assign(of(key), { onScreen, state: { ...IDLE, done: true } })
  changed()
}

/** Lets go of all that is written and not saved of a thing that is deleted: `organisation:<id>`. */
export function forgetForms(whose: string): void {
  for (const key of new Set([...[...held.keys()].filter(isOf(whose)), ...draftKeys(whose)]))
    forgetForm(key)
}

/** A form that stays open once saved, for the next one. */
export function startOver(key: string): void {
  const h = of(key)
  h.landed = false
  h.state = IDLE
  changed()
}

/** `keep` is told when the ids it has asked under change. */
export const makeOnce =
  (h: { ids: Record<string, string> }, keep: () => void = () => {}): MakeOnce =>
  async (what, create, change) => {
    const before = h.ids[what]
    const id = (h.ids[what] ??= newUuid())
    // Kept before it is asked: a page gone before the answer asks under the same id.
    if (!before) keep()
    try {
      const made = await create(id)
      return before && change ? await change(made) : made
    } catch (error) {
      // Made and deleted since, that id makes nothing: the next press asks under another.
      if (error instanceof ApiError && error.status === 404) {
        delete h.ids[what]
        keep()
      }
      throw error
    }
  }

/** Nothing was written: fields of this edit were changed elsewhere too. */
class AlsoChanged extends Error {
  readonly fields: FormField<object>[]
  constructor(
    fields: FormField<never>[],
    readonly now: object,
  ) {
    super()
    this.fields = fields as unknown as FormField<object>[]
  }
}

export type FormSave<V, S> = {
  key: string
  /** What could not be saved, as the foot names it: "the new person". */
  name: string
  back: WayBack
  spec: FormSpec<V> | null
  values: V
  opened: V
  /** An edit: the thing as it is now, null once it is gone. */
  read?: (() => Promise<V | null>) | undefined
  write: (form: { values: V; opened: V; make: MakeOnce }) => Promise<S>
  /**
   * A value written in place, with no Save to press again: one not saved is said for as long as it
   * is, and one written while another is on its way is sent after it.
   */
  stays?: boolean
  /** Such a value chosen from a list: refused, no text of anybody's is lost. */
  isPicked?: boolean
  /** Such a value written in a request that outlives the page; null when `write` does. */
  leave?: (() => Promise<unknown>) | null
  meta: NonNullable<Register['mutationMeta']>
}

/**
 * Saves a form. It goes on over a change of page: a form still on screen hears how it went, and
 * one that is not keeps its words and says at the foot that it failed.
 */
export async function saveForm<V extends object, S>(
  qc: QueryClient,
  form: FormSave<V, S>,
): Promise<void> {
  const { key, name, back, spec, values, opened, read, write, stays = false, meta } = form
  const { isPicked = false } = form
  const h = of(key)
  if (h.state.busy) {
    if (!stays) return
    h.leave = form.leave ?? null
    keepForm(key, { values, opened })
    h.values = values
    h.next = (left) => saveForm(qc, { ...form, opened: left as V })
    return changed()
  }
  h.landed = false
  h.leave = form.leave ?? null
  keepForm(key, { values, opened })
  h.asked = { name, back }
  h.values = values
  h.opened = opened
  h.inPlace = stays ? { isPicked } : null
  h.failed = null
  h.dismissed = false
  h.state = { ...IDLE, busy: true }
  changed()
  // Signed out, or another account's page by now: what it holds is gone.
  const isGone = () => held.get(key) !== h
  const keepIds = () => {
    if (!isGone()) keepForm(key, keptDraft<KeptForm<V>>(key) ?? { values, opened })
  }
  /** Of one value only the last that was written counts, however the one before it went. */
  const goesOn = (left: V) => {
    const { next } = h
    if (!next) return false
    h.next = null
    h.state = IDLE
    void next(left)
    return true
  }
  const failed = (state: Partial<FormState>) => {
    if (isGone() || goesOn(opened)) return
    h.state = { ...IDLE, ...state }
    const { error } = h.state
    // Refused as another account's, no form of this page can be saved: that is what is said.
    const why = isOtherAccount(error) ? problemText(error) : null
    if (!h.onScreen || h.away) h.failed = { name, back, at: ++count, why }
    changed()
  }
  try {
    const saved = await qc
      .getMutationCache()
      .build(qc, {
        mutationFn: async () => {
          const now = read && spec ? await read() : null
          const fields =
            now && spec
              ? changedElsewhere(spec, { values, opened, now, seen: h.seen as V | null })
              : []
          if (now && fields.length > 0) throw new AlsoChanged(fields, now)
          const saved = await write({ values, opened, make: makeOnce(h, keepIds) })
          if (!isGone()) {
            // What waits is kept still.
            if (!h.next) {
              forgetDraft(key)
              h.landed = true
            }
            h.seen = null
            h.ids = {}
          }
          return saved
        },
        networkMode: 'always',
        meta: { ...meta, ownsError: true },
      })
      .execute(undefined)
    if (isGone() || goesOn(values)) return
    h.values = null
    const onScreen = h.onScreen as ((saved: S) => void) | null
    if (!onScreen) held.delete(key)
    else h.state = { ...IDLE, done: true }
    changed()
    onScreen?.(saved)
  } catch (error) {
    if (!(error instanceof AlsoChanged)) return failed({ error })
    const { fields, now } = error
    h.seen = Object.assign({ ...(h.seen ?? opened) }, ...fields.map((f) => partOf(now, f)))
    failed({ elsewhere: { labels: fields.map((f) => f.label), now } })
  }
}

/**
 * The page is going: a value written in place that is not known to be saved goes now, whether its
 * save is on its way or waits its turn. If the page stays after all, its save goes on as before.
 */
export function leaveForms(): void {
  for (const { state, leave } of held.values()) if (state.busy) leave?.().catch(() => {})
}

/**
 * Whether leaving loses what is held: a value written in place that is not saved, or a form that
 * nobody sees and that is on its way or failed. Not one whose failure was said and closed: its
 * words stay in the tab, and are there again with the page they were written on. That page cannot
 * be opened again once it is closed to the person, so then they count.
 */
const isLeft = (h: Held) =>
  h.values !== null &&
  !h.landed &&
  (!h.dismissed || isClosed()) &&
  (h.inPlace !== null || h.failed !== null || h.dismissed || (h.state.busy && !h.onScreen))

/** A form that is saved and still drawn, until the page it goes to is there. */
const isClosing = (h: Held) => h.landed && !h.inPlace && h.onScreen !== null

// Here rather than where each is shown: its save may be refused once that is closed.
holdsText(() => {
  const all = [...held.values()]
    .filter((h) => isLeft(h) && !h.inPlace?.isPicked)
    .flatMap((h) => textsIn(h.values, h.opened))
  return all.length > 0 ? all : null
})

/**
 * Waits for the saves on their way, at most so long; whether all of them are saved. A form that is
 * on the page and was refused asks by itself (`leaveGuard`).
 */
export async function finishValues(most: number): Promise<boolean> {
  const isBusy = () => [...held.values()].some((h) => h.state.busy || isClosing(h))
  await until(() => !isBusy(), subscribeToForms, most)
  return !isBusy() && ![...held.values()].some(isLeft)
}

/** The longest a dialog takes to go from the page once its save is answered. */
const CLOSING_MS = 50

/**
 * The same for every write on its way, whoever sent it: a dialog with a mutation of its own holds
 * nothing here. One that is refused has its words in its box again.
 */
export async function finishWrites(qc: QueryClient, most: number): Promise<boolean> {
  const cache = qc.getMutationCache()
  const isBusy = () => cache.getAll().some((m) => m.state.status === 'pending')
  if (!isBusy()) return true
  await until(
    () => !isBusy(),
    (tell) => cache.subscribe(tell),
    most,
  )
  // What landed closes its dialog first: the words in it are saved.
  await new Promise((done) => setTimeout(done, CLOSING_MS))
  return !isBusy()
}

/** Resolves once `is`, looked at again each time that `subscribe` tells, at most so long after. */
async function until(
  is: () => boolean,
  subscribe: (tell: () => void) => () => void,
  most: number,
): Promise<void> {
  if (is()) return
  await new Promise<void>((done) => {
    const end = () => {
      clearTimeout(timer)
      stop()
      done()
    }
    const timer = setTimeout(end, most)
    const stop = subscribe(() => {
      if (is()) end()
    })
  })
}

/** A thing as it is now, null once it is not there. */
export async function orGone<T>(asked: Promise<T>): Promise<T | null> {
  try {
    return await asked
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

/** The dialog the foot's Open draws again. */
let drawn: ((close: () => void) => ReactElement) | null = null
export const drawnAgain = () => drawn
export function drawAgain(draw: typeof drawn): void {
  drawn = draw
  changed()
}
heldForAccount(() => drawAgain(null))
