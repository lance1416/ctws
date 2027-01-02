import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorState, type Extension, Prec } from '@codemirror/state'
import { type DecorationSet, type EditorView, keymap } from '@codemirror/view'
import { memberIn } from '@ctws/core'
import type { SyntaxNode } from '@lezer/common'
import { mentionOf } from '../notes/mention'
import { linkParts } from './links'

/** A mention of a thing or a member: all of it, and where its words start and end in it. */
type Place = { from: number; to: number; start: number; end: number }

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
  return isHidden ? { from, to, start, end } : null
}

/**
 * What the keys that delete do to a mention: one that would take any of its marks, which nobody
 * sees, takes all of it, and one Undo has it back. Within its words they take letters.
 *
 * `hiddenIn` gives what is drawn in place of the text; none where the text is shown as its source.
 */
export function wholeMention(hiddenIn: (state: EditorState) => DecorationSet | null): Extension {
  const take = EditorState.transactionFilter.of((tr) => {
    const event = ['delete.backward', 'delete.forward'].find((e) => tr.isUserEvent(e))
    const hidden = event ? hiddenIn(tr.startState) : null
    if (!event || !hidden) return tr
    const changes: { from: number; to: number }[] = []
    let isMention = false
    tr.changes.iterChanges((from, to) => {
      const taken = { from, to }
      for (const m of [
        mentionAt(tr.startState, hidden, from, 1),
        mentionAt(tr.startState, hidden, to, -1),
      ]) {
        if (!m || !((from < m.start && to > m.from) || (to > m.end && from < m.to))) continue
        isMention = true
        taken.from = Math.min(taken.from, m.from)
        taken.to = Math.max(taken.to, m.to)
      }
      changes.push(taken)
    })
    if (!isMention) return tr
    return {
      changes,
      userEvent: event,
      scrollIntoView: true,
      annotations: isolateHistory.of('full'),
    }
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
  const keys = keymap.of([
    {
      any: (view, e) => {
        if (e.key === 'Backspace' || e.key === 'Delete') settle(view, e.key === 'Delete')
        return false
      },
    },
  ])
  return [take, Prec.highest(keys)]
}
