import { type EditorState, MapMode, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import { lineTask, mentionLink } from '@ctws/core'
import { newUuid } from '../http/saveEditor'
import { inLiteralBlock } from './literal'

/**
 * The page makes a task of a line and says how it went: once it is there, the line gets its
 * mention. `id` is the task's, the same when it is tried again, so that makes no second one.
 */
export type MakeTask = (
  task: { id: string; title: string },
  done: (isMade: boolean) => void,
) => void

/** How long a line is tinted. */
const TINT_MS = 1500

/** The lines whose task is being made, by a place in each, wherever the text around it goes. */
const wait = StateEffect.define<{ id: string; at: number }>()
const waited = StateEffect.define<string>()
const waiting = StateField.define<ReadonlyMap<string, number>>({
  create: () => new Map(),
  update: (was, tr) => {
    let now = was
    // A line taken away takes its place with it: the mention does not land on its neighbour.
    if (tr.docChanged)
      now = new Map(
        [...was].flatMap(([id, at]) => {
          // At the line's end: a line begun after it leaves the place where it was.
          const to = tr.changes.mapPos(at, -1, MapMode.TrackDel)
          return to === null ? [] : [[id, to] as const]
        }),
      )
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

/** Tints the line at `at` for a moment: the one that was asked for. */
export function tintLine(view: EditorView, at: number) {
  view.dispatch({ effects: tint.of(at) })
  setTimeout(() => {
    if (view.dom.isConnected) view.dispatch({ effects: tint.of(null) })
  }, TINT_MS)
}

/**
 * The title of the task the cursor's line would become, or the line of `place`; null where it would
 * become none.
 */
export function taskOfLine(state: EditorState, place = state.selection.main.head): string | null {
  if (state.selection.ranges.length > 1 || inLiteralBlock(state, place)) return null
  return lineTask(state.doc.lineAt(place).text)
}

/** The tasks being made just now. */
const busy = new Set<string>()

/**
 * Makes the line of `place` a task: its words stay as they are, the task's mention after them.
 * `closed` has the text with it when the editor has gone by then.
 */
export function makeLineTask(
  view: EditorView,
  make: MakeTask,
  closed: (was: string, text: string) => void,
  place = view.state.selection.main.head,
): boolean {
  const title = taskOfLine(view.state, place)
  if (title === null) return false
  const at = view.state.doc.lineAt(place).to
  // Asked again after it failed, it is the same task.
  const before = [...view.state.field(waiting)].find(
    ([, its]) => view.state.doc.lineAt(its).to === at,
  )?.[0]
  const id = before ?? newUuid()
  if (busy.has(id)) return true
  if (!before) view.dispatch({ effects: wait.of({ id, at }) })
  busy.add(id)
  make({ id, title }, (isMade) => {
    busy.delete(id)
    const now = view.state.field(waiting).get(id)
    // Gone into code while the task was made: nothing is written there.
    if (!isMade || now === undefined || inLiteralBlock(view.state, now)) return
    const { text, to } = view.state.doc.lineAt(now)
    const insert = `${/\s$/.test(text) ? '' : ' '}${mentionLink('task', id, title)}`
    if (!view.dom.isConnected) {
      const was = view.state.doc.toString()
      return closed(was, was.slice(0, to) + insert + was.slice(to))
    }
    view.dispatch({
      changes: { from: to, insert },
      effects: waited.of(id),
      userEvent: 'input.task',
    })
    tintLine(view, to)
  })
  return true
}
