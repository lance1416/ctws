import type { WorkspaceId } from '@ctws/contracts'
import { spaceKey } from '../http/space'

/**
 * Esc closes a form without asking and keeps what was
 * typed, so opening the same form again brings it back. Only Cancel lets it go, asking first.
 * Kept for the tab, by the form's key, until saved, discarded or signed out; a reload keeps it.
 */
const DRAFT = 'ctws.draft.'
/** Those of this page's workspace: a form of one never opens with what was typed in another. */
const PREFIX = spaceKey(DRAFT)
/** Whose they are: a session can end under the page, and someone else sign in. */
const OWNER = 'ctws.draft-owner'
/** The owner this page last heard of, for a browser that refuses storage. */
let known: string | null = null

/** Storage the browser may refuse (a private window): then there is nothing kept. */
function store(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function keptDraft<T>(key: string): T | undefined {
  try {
    const raw = store()?.getItem(PREFIX + key)
    return raw ? (JSON.parse(raw) as T) : undefined
  } catch {
    return undefined
  }
}

/** Keeps a form's values, or lets them go when nothing was typed (`null`). */
export function keepDraft(key: string, values: unknown) {
  try {
    if (values === null) store()?.removeItem(PREFIX + key)
    else store()?.setItem(PREFIX + key, JSON.stringify(values))
  } catch {
    // Full or refused: the form still works, it just keeps nothing.
  }
}

/**
 * Hands words to the form of this key on a page of another workspace, the next that this tab
 * loads; `null` takes them back. Whether the browser did: else they are only here.
 */
export function handDraft(team: WorkspaceId, key: string, values: unknown): boolean {
  try {
    const s = store()
    const name = spaceKey(DRAFT, team) + key
    if (values === null) s?.removeItem(name)
    else s?.setItem(name, JSON.stringify(values))
    return s !== null
  } catch {
    return false
  }
}

export const forgetDraft = (key: string) => keepDraft(key, null)

/** The keys of what is kept of `whose`: its own, and those that go on from it with a colon. */
export function draftKeys(whose: string): string[] {
  return Object.keys(store() ?? {}).flatMap((k) => {
    const key = k.startsWith(PREFIX) ? k.slice(PREFIX.length) : null
    return key !== null && isOf(whose)(key) ? [key] : []
  })
}

export const isOf = (whose: string) => (key: string) => key === whose || key.startsWith(`${whose}:`)

/** What else of an account's is held in memory over every page, and lets go of it when told to. */
const holders = new Set<() => void>()

/** `forget` runs when the account signs out, or another signs in. Returns what stops that. */
export function heldForAccount(forget: () => void): () => void {
  holders.add(forget)
  return () => void holders.delete(forget)
}

/** Told apart by how many times the drafts were let go: a form drawn before is another account's. */
let turn = 0
export const draftsTurn = () => turn

/** Signing out: the next to sign in may be someone else, so those of every workspace go. */
export function forgetDrafts() {
  turn++
  for (const forget of [...holders]) forget()
  const s = store()
  if (!s) return
  for (const key of Object.keys(s)) if (key.includes(DRAFT)) s.removeItem(key)
}

/** `account` is signed in, before any form of its is drawn: another's drafts go, its own stay. */
export function draftsAre(account: string) {
  const s = store()
  const owner = known ?? storedOwner(s)
  known = account
  if (owner && owner !== account) forgetDrafts()
  try {
    s?.setItem(OWNER, account)
  } catch {
    // Refused: nothing is kept there either.
  }
}

function storedOwner(s: Storage | null): string | null {
  try {
    return s?.getItem(OWNER) ?? null
  } catch {
    return null
  }
}
