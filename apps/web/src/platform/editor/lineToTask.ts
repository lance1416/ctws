import { type EditorState, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import { lineTask, mentionLink } from '@ctws/core'

/** How the menus write its keys. */
export const TASK_KEYS = 'Ctrl+Shift+Enter'

/**
 * The page makes a task of a line and says how it went: once it is there, the line gets its
 * mention. `id` is the task's, the same when it is tried again, so that makes no second one.
 */
export type MakeTask = (task: { id: string; title: string }, done: (isMade: boolean) => void) => void

/** How long the line of a task just made is tinted. */
const TINT_MS = 1500

/** The lines whose task is being made, by a place in each, wherever the text around it goes. */
const wait = StateEffect.define<{ id: string; at: number }>()
const waited = StateEffect.define<string>()
const waiting = StateField.define<ReadonlyMap<string, number>>({
  create: () => new Map(),
  update: (was, tr) => {
    let now = was
    if (tr.docChanged) now = new Map([...was].map(([id, at]) => [id, tr.changes.mapPos(at, 1)]))
    for (const e of tr.effects) {
      if (e.is(wait)) now = new Map([...now, [e.value.id, e.value.at]])
      else if (e.is(waited)) now = new Map([...now].filter(([id]) => id !== e.value))
    }
    return now
  },
})

const tint = StateEffect.define<number | null>()
const tinted = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (was, tr) => {
    let now = was.map(tr.changes)
    for (const e of tr.effects)
      if (e.is(tint))
        now =
          e.value === null
            ? Decoration.none
            : Decoration.set(
                Decoration.line({ class: 'cm-md-made' }).range(tr.state.doc.lineAt(e.value).from),
              )
    return now
  },
  provide: (field) => EditorView.decorations.from(field),
})

export const lineToTask = [waiting, tinted]

/** The title of the task the cursor's line would become; null where it would become none. */
export function taskOfLine(state: EditorState): string | null {
  const { ranges, main } = state.selection
  if (ranges.length > 1) return null
  return lineTask(state.doc.lineAt(main.head).text)
}

/** The tasks being made just now. */
const busy = new Set<string>()

/**
 * Makes the cursor's line a task: its words stay as they are, the task's mention after them.
 * `closed` has the text with it when the editor has gone by then.
 */
export function makeLineTask(
  view: EditorView,
  make: MakeTask,
  closed: (was: string, text: string) => void,
): boolean {
  const title = taskOfLine(view.state)
  if (title === null) return false
  const at = view.state.doc.lineAt(view.state.selection.main.head).to
  // Asked again after it failed, it is the same task.
  const before = [...view.state.field(waiting)].find(([, place]) => place === at)?.[0]
  const id = before ?? crypto.randomUUID()
  if (busy.has(id)) return true
  if (!before) view.dispatch({ effects: wait.of({ id, at }) })
  busy.add(id)
  make({ id, title }, (isMade) => {
    busy.delete(id)
    const place = view.state.field(waiting).get(id)
    if (!isMade || place === undefined) return
    const { text, to } = view.state.doc.lineAt(place)
    const insert = `${/\s$/.test(text) ? '' : ' '}${mentionLink('task', id, title)}`
    if (!view.dom.isConnected) {
      const was = view.state.doc.toString()
      return closed(was, was.slice(0, to) + insert + was.slice(to))
    }
    view.dispatch({
      changes: { from: to, insert },
      effects: [waited.of(id), tint.of(to)],
      userEvent: 'input.task',
    })
    setTimeout(() => view.dispatch({ effects: tint.of(null) }), TINT_MS)
  })
  return true
}

/** Its key, read by the key and not the character, for vim's keys to leave alone too. */
export const isTaskKey = (e: KeyboardEvent): boolean =>
  (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key === 'Enter'
