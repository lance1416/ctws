import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import {
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type SelectionRange,
  StateField,
} from '@codemirror/state'
import { type DecorationSet, EditorView, keymap } from '@codemirror/view'
import { memberIn } from '@ctws/core'
import type { SyntaxNode } from '@lezer/common'
import { mentionOf } from '../notes/mention'
import { linkParts } from './links'
import { vimCommands } from './vim'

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

type Ends = { from: number; to: number }
type Taken = Ends & { isWhole: boolean }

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

/** A key that types one; 229 is one an IME has taken, whatever its name. */
const isLetter = (e: KeyboardEvent) =>
  e.keyCode === 229 || (e.key.length === 1 && !e.ctrlKey && !e.metaKey)

/**
 * Whether the last thing done was to write. The cursor is put outside before a letter is, so one
 * at the end of a name just written in is still in it: its last word is being replaced.
 */
const isWriting = StateField.define<boolean>({
  create: () => false,
  update: (is, tr) => (tr.docChanged ? tr.isUserEvent('input') : is && !tr.selection),
})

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
  /**
   * Before a key or a text does anything: the ends of the selection where they look to be, by
   * `ready`, and not among marks that nobody sees.
   */
  const settle = (view: EditorView, ready: (r: SelectionRange, hidden: DecorationSet) => Ends) => {
    const { state } = view
    const hidden = hiddenIn(state)
    if (!hidden || state.readOnly) return
    const ranges = state.selection.ranges.map((r) => {
      const { from, to } = ready(r, hidden)
      return from === r.from && to === r.to ? r : EditorSelection.range(from, to)
    })
    if (ranges.some((r, i) => r !== state.selection.ranges[i]))
      view.dispatch({ selection: EditorSelection.create(ranges, state.selection.mainIndex) })
  }
  /** At an edge of its words the cursor looks to be outside a mention: there it is, then. */
  const outside = (view: EditorView, forward = false) =>
    settle(view, (r, hidden) => {
      const m = r.empty ? mentionAt(view.state, hidden, r.head, -1) : null
      if (!m || r.head <= m.from || r.head >= m.to) return r
      const [isBefore, isAfter] = [r.head <= m.start, r.head >= m.end]
      const at = isBefore && (forward || !isAfter) ? m.from : isAfter ? m.to : r.head
      return { from: at, to: at }
    })
  /** A selection with all of the mentions it takes a part of. */
  const whole = (view: EditorView) =>
    settle(view, (r, hidden) => (r.empty ? r : takenFor(view.state, hidden, r.from, r.to, true)))
  const write = (view: EditorView, isLineEnd = false) => {
    if (vimCommands(view)) return
    if (isLineEnd || !view.state.field(isWriting)) outside(view)
    whole(view)
  }

  const events = EditorView.domEventHandlers({
    // What is cut is what goes, and the clipboard has it all.
    cut: (_, view) => whole(view),
    paste: (_, view) => write(view),
    // Before the first letter: the cursor cannot be moved under a composition. Safari starts one
    // before it tells of the key.
    compositionstart: (_, view) => write(view),
  })
  const keys = keymap.of([
    {
      any: (view, e) => {
        if (vimCommands(view)) return false
        if (e.key === 'Backspace' || e.key === 'Delete') outside(view, e.key === 'Delete')
        else if (e.key === 'Enter') write(view, true)
        else if (/^(Process|Unidentified|Dead)$/.test(e.key) || isLetter(e)) write(view)
        return false
      },
    },
  ])
  // Dictated, or from the list of emoji: a text that no key comes before.
  const text = EditorView.inputHandler.of((view, from, to, put) => {
    const { main, ranges } = view.state.selection
    if (view.composing || ranges.length > 1 || from !== main.from || to !== main.to) return false
    write(view)
    if (view.state.selection.main.eq(main)) return false
    view.dispatch(view.state.replaceSelection(put), {
      userEvent: 'input.type',
      scrollIntoView: true,
    })
    return true
  })
  return [isWriting, take, Prec.highest([events, keys, text])]
}
