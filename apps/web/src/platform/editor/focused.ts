import { useSyncExternalStore } from 'react'

/** What the phone's row over the keyboard does: marks, `@`, a link, a task of the line, and undo. */
export type EditorAction = 'heading' | 'list' | 'task' | 'mention' | 'link' | 'makeTask' | 'undo'

/** The link's window from a menu: "Add a link…", or "Edit link…" with the cursor on one. */
export type LineLink = { label: string; run: () => void }

/** The editor with the focus, as the page around it reaches it. */
export type FocusedEditor = {
  /** Its Esc, done: true when it was the editor's (its `@` list, vim back to NORMAL). */
  escape: () => boolean
  /** The phone's buttons, on the text where its cursor is. */
  act: (action: EditorAction) => void
  /** The caret's line is kept above the phone's row while that shows, and no longer. */
  clearOfRow: (shows: boolean) => void
  /** Whether the phone's button does anything where the cursor is. */
  can: (action: EditorAction) => boolean
  /** What makes the cursor's line a task, as the line is now; null where nothing can. */
  lineTask: () => (() => void) | null
  /** Asks for a link where the cursor is, and what that is called there. */
  link: () => LineLink | null
}

/**
 * The editor with the focus. A layer that hears Esc before the editor does (a dialog listens on the
 * whole document first) asks it here, rather than swallowing the key: a key a layer has marked
 * done, the editor no longer acts on. The phone's row
 * over the keyboard is drawn while there is one. No CodeMirror here: layers import this, and the
 * editor's code is fetched only where writing starts.
 */
let focused: FocusedEditor | null = null
const heard = new Set<() => void>()

const listen = (h: () => void) => {
  heard.add(h)
  return () => void heard.delete(h)
}

/** Said by an editor as it takes the focus, and, with the same object, as it lets it go. */
export function holdFocus(editor: FocusedEditor): void {
  focused = editor
  heard.forEach((h) => h())
}

export function releaseFocus(editor: FocusedEditor): void {
  if (focused !== editor) return
  focused = null
  heard.forEach((h) => h())
}

export function useFocusedEditor(): FocusedEditor | null {
  return useSyncExternalStore(listen, () => focused)
}

/** Said by the focused editor as its text or its cursor changes. */
export function lineChanged(editor: FocusedEditor): void {
  if (focused === editor) heard.forEach((h) => h())
}

/** Whether the button for `action` does anything, as the line is written. */
export const useCan = (editor: FocusedEditor, action: EditorAction): boolean =>
  useSyncExternalStore(listen, () => editor.can(action))

/** What makes the line being written a task; null where nothing can. */
export const lineTaskNow = (): (() => void) | null => focused?.lineTask() ?? null

/** What asks for a link in the text being written; null while none is. */
export const lineLinkNow = (): LineLink | null => focused?.link() ?? null

/** The focused editor's Esc, done: true when it was the editor's, and the layer stays. */
export function escapeInEditor(): boolean {
  return focused?.escape() ?? false
}

/**
 * Keys the editor kept from vim and passed on to the page (Esc in NORMAL, Ctrl K): CodeMirror marks
 * any key it was handed as done, so the pane, the inspector and the page's keys read these as not.
 */
const passed = new WeakSet<Event>()

export const passOn = (e: Event): void => void passed.add(e)

/** Whether a key is done: marked so, and not merely passed on by the editor. */
export const keyDone = (e: Event): boolean => e.defaultPrevented && !passed.has(e)
