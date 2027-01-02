import { type EditorState, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'

/** Where the words are found, and which of them is the one the bar is on. */
export type Found = { count: number; index: number }

type Place = { from: number; to: number }
type Finding = { query: string; at: readonly Place[]; index: number }

const NONE: Finding = { query: '', at: [], index: -1 }
const setFinding = StateEffect.define<Finding>()

/** What a name has a `\` before, in the words of a mention. */
const ESCAPED = /\\?[[\]`$]|\\\\/g

/** Every place `query` is in the text, case aside, with or without the `\` a mention is stored with. */
function placesOf(state: EditorState, query: string): Place[] {
  if (!query) return []
  // Matched in the text itself: in lower case some letters are longer, and places after them move.
  const literal = query
    .replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    .replace(ESCAPED, (c) => (c === '\\\\' ? '\\\\{1,2}' : `\\\\?${c}`))
  return [...state.doc.toString().matchAll(new RegExp(literal, 'giu'))].map((m) => ({
    from: m.index,
    to: m.index + m[0].length,
  }))
}

/**
 * Every place the words are, marked, the one the bar is on marked darker. Its own marks, not the
 * selection's: the bar keeps the focus, and an editor without it draws no selection.
 */
export const findInNote = StateField.define<Finding>({
  create: () => NONE,
  update(was, tr) {
    for (const e of tr.effects) if (e.is(setFinding)) return e.value
    if (!tr.docChanged || !was.query) return was
    // Typed while finding: the places move with the text.
    const at = placesOf(tr.state, was.query)
    return { query: was.query, at, index: Math.min(was.index, at.length - 1) }
  },
  provide: (field) =>
    EditorView.decorations.from(field, (f): DecorationSet => {
      return Decoration.set(
        f.at.map(({ from, to }, i) =>
          Decoration.mark({ class: i === f.index ? 'cm-md-found-here' : 'cm-md-found' }).range(
            from,
            to,
          ),
        ),
      )
    }),
})

/** The bar's index on the place `step` away from where it is, round the ends. */
function stepTo(f: Finding, step: number): number {
  if (f.at.length === 0) return -1
  return (f.index + step + f.at.length) % f.at.length
}

function show(view: EditorView, f: Finding): Found {
  const from = f.at[f.index]?.from
  view.dispatch({
    effects: [
      setFinding.of(f),
      ...(from === undefined ? [] : [EditorView.scrollIntoView(from, { y: 'center' })]),
    ],
  })
  return { count: f.at.length, index: f.index }
}

/** Finds `query`, on the first place at or after the cursor. */
export function find(view: EditorView, query: string): Found {
  const at = placesOf(view.state, query)
  const head = view.state.selection.main.from
  const first = at.findIndex((p) => p.from >= head)
  return show(view, { query, at, index: at.length === 0 ? -1 : first === -1 ? 0 : first })
}

/** The next place (1) or the one before (-1). */
export function findStep(view: EditorView, step: 1 | -1): Found {
  const f = view.state.field(findInNote)
  return show(view, { ...f, index: stepTo(f, step) })
}

/** Done finding: the marks go, the cursor on the place the bar was on. */
export function findDone(view: EditorView): void {
  const f = view.state.field(findInNote)
  const at = f.at[f.index]
  view.dispatch({
    effects: setFinding.of(NONE),
    ...(at ? { selection: { anchor: at.from, head: at.to } } : {}),
  })
  view.focus()
}
