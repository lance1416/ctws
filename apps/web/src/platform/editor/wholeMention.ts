import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState, type Extension, Prec } from '@codemirror/state'
import { type DecorationSet, EditorView, keymap } from '@codemirror/view'
import { memberIn } from '@ctws/core'
import type { SyntaxNode } from '@lezer/common'
import { mentionOf } from '../notes/mention'
import { linkParts } from './links'

/**
 * A mention of a thing or a member: all of it, where its words start and end in it, and where a `\`
 * stands before a letter of them.
 */
type Place = { from: number; to: number; start: number; end: number; escapes: number[] }

/** The mention `pos` is in, or at the edge of on that `side`, where its marks are `hidden`. */
function mentionAt(
  state: EditorState,
  hidden: DecorationSet,
  pos: number,
  side: 1 | -1,
): Place | null {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
  while (node && node.name !== 'Link') node = node.parent
  const parts = node && linkParts(node)
  if (!node || !parts?.url) return null
  const address = state.sliceDoc(parts.url.from, parts.url.to)
  if (!mentionOf(address) && !memberIn(address)) return null
  const { from, to } = node
  const [start, end] = [parts.open.to, parts.close.from]
  let isHidden = false
  hidden.between(end, to, (a, b) => {
    if (a <= end && b >= to) isHidden = true
  })
  if (!isHidden) return null
  return { from, to, start, end, escapes: node.getChildren('Escape').map((e) => e.from) }
}

type Taken = { from: number; to: number; isWhole: boolean }

/**
 * What goes where the text from `from` to `to` is to go: all of a mention it takes any of the marks
 * of, or the last of the words of; of other words the `\` before a letter with the letter. What was
 * `selected` only as far as the marks, which are not seen, is beside the mention.
 */
function takenFor(
  state: EditorState,
  hidden: DecorationSet,
  from: number,
  to: number,
  selected: boolean,
): Taken {
  const taken: Taken = { from, to, isWhole: false }
  for (const m of [mentionAt(state, hidden, from, 1), mentionAt(state, hidden, to, -1)]) {
    if (!m || from >= m.to || to <= m.from) continue
    if (selected && to <= m.start && from < m.from) taken.to = m.from
    else if (selected && from >= m.end && to > m.to) taken.from = m.to
    else {
      for (const e of m.escapes) {
        if (from === e + 1) taken.from = e
        if (to === e + 1) taken.to = e + 2
      }
      const left = state.sliceDoc(m.start, taken.from) + state.sliceDoc(taken.to, m.end)
      if (from >= m.start && to <= m.end && left !== '' && left !== '@') continue
      taken.from = Math.min(taken.from, m.from)
      taken.to = Math.max(taken.to, m.to)
      taken.isWhole = true
    }
  }
  return taken
}

const SELECTED = ['delete.selection', 'delete.cut']
const DELETES = ['delete.backward', 'delete.forward', ...SELECTED]

/**
 * What deleting and cutting do to a mention: what would take any of its marks, which nobody sees,
 * or the last of its words, takes all of it, and one Undo has it back. Within its words letters go.
 *
 * `hiddenIn` gives what is drawn in place of the text; none where the text is shown as its source.
 */
export function wholeMention(hiddenIn: (state: EditorState) => DecorationSet | null): Extension {
  const take = EditorState.transactionFilter.of((tr) => {
    const event = DELETES.find((e) => tr.isUserEvent(e))
    const hidden = event ? hiddenIn(tr.startState) : null
    if (!event || !hidden) return tr
    const changes: Taken[] = []
    let isSame = true
    tr.changes.iterChanges((from, to) => {
      const taken = takenFor(tr.startState, hidden, from, to, SELECTED.includes(event))
      if (taken.isWhole || taken.from !== from || taken.to !== to) isSame = false
      changes.push(taken)
    })
    if (isSame) return tr
    return {
      changes,
      userEvent: event,
      scrollIntoView: true,
      ...(changes.some((c) => c.isWhole) && { annotations: isolateHistory.of('full') }),
    }
  })
  /** What is cut is what goes: the selection is made that first, and the clipboard has it all. */
  const cut = EditorView.domEventHandlers({
    cut: (_, view) => {
      const { state } = view
      const hidden = hiddenIn(state)
      if (!hidden || state.readOnly || state.selection.ranges.every((r) => r.empty)) return
      const ranges = state.selection.ranges.map((r) => {
        if (r.empty) return r
        const { from, to } = takenFor(state, hidden, r.from, r.to, true)
        return EditorSelection.range(from, to)
      })
      const selection = EditorSelection.create(ranges, state.selection.mainIndex)
      if (!selection.eq(state.selection)) view.dispatch({ selection })
    },
  })
  /** At an edge of the words the cursor looks to be outside the mention: there it is, then. */
  const settle = (view: EditorView, forward: boolean) => {
    const { state } = view
    const { head, empty } = state.selection.main
    const hidden = hiddenIn(state)
    const m = empty && hidden ? mentionAt(state, hidden, head, -1) : null
    if (!m || head <= m.from || head >= m.to) return
    const [isBefore, isAfter] = [head <= m.start, head >= m.end]
    if (isBefore && (forward || !isAfter)) view.dispatch({ selection: { anchor: m.from } })
    else if (isAfter) view.dispatch({ selection: { anchor: m.to } })
  }
  // End leaves the cursor at the edge of a name: a mention pasted into another is none.
  const paste = EditorView.domEventHandlers({ paste: (_, view) => settle(view, false) })
  const keys = keymap.of([
    {
      any: (view, e) => {
        if (e.key === 'Backspace' || e.key === 'Delete') settle(view, e.key === 'Delete')
        return false
      },
    },
  ])
  return [take, Prec.highest([cut, paste, keys])]
}
