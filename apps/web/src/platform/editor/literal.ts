import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

/*
 * Where the text is kept as typed: code, and maths. A mark written there is no mark, and breaks
 * what is there (a diagram no longer draws).
 */

/** A `$$ … $$` block, one paragraph of lines. Markdown's own grammar has no maths. */
export const BLOCK_MATH = /^\$\$([\s\S]+?)\$\$$/
/** `$…$` within a line, not `$$`, not a lone price. */
export const INLINE_MATH = /(?<![$\\])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g

/** A long note may not have been read as far as this yet. */
const treeTo = (state: EditorState, to: number) =>
  ensureSyntaxTree(state, to, 100) ?? syntaxTree(state)

/** Whether the line at `pos` is one of a fenced or indented code block, or of a `$$` block. */
export function inLiteralBlock(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos)
  let found = false
  treeTo(state, line.to).iterate({
    from: line.from,
    to: line.to,
    enter: (n) => {
      if (n.name === 'FencedCode' || n.name === 'CodeBlock') found = true
      else if (n.name === 'Paragraph' && BLOCK_MATH.test(state.sliceDoc(n.from, n.to))) found = true
      return !found
    },
  })
  return found
}

/** Whether `pos` is between the dollars of maths within a line. */
export function inLineMaths(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos)
  const at = pos - line.from
  return [...line.text.matchAll(INLINE_MATH)].some(
    (m) => m.index < at && at < m.index + m[0].length,
  )
}

/** Whether what is put in at `pos` would be in code or maths: in a block, or between the marks. */
export function inLiteral(state: EditorState, pos: number): boolean {
  if (inLiteralBlock(state, pos) || inLineMaths(state, pos)) return true
  let found = false
  treeTo(state, state.doc.lineAt(pos).to).iterate({
    from: pos,
    to: pos,
    enter: (n) => {
      if (n.name === 'InlineCode' && n.from < pos && pos < n.to) found = true
    },
  })
  return found
}
