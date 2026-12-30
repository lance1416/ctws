import { syntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState, type StateCommand } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { hasLink, linkText, WEB, wordsOf } from './commands'
import { linkParts } from './links'
import { inLineMaths, inLiteralBlock } from './literal'

/** A link as it is asked for: the words it is read by, none for the address itself, and its address. */
export type AskedLink = { name: string; address: string }

/** What it is made of or put over in the text, and what is known of it already. */
type Place = AskedLink & { from: number; to: number }

/** What an address is part of as it stands in the text, and what a link cannot go inside. */
const WHOLE = new Set(['Link', 'Image', 'Autolink', 'URL', 'InlineCode'])

/** The outermost of them that has all of `from` to `to` in it, or null. */
function wholeAt(state: EditorState, from: number, to: number): SyntaxNode | null {
  let found: SyntaxNode | null = null
  for (const side of [1, -1] as const)
    for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(from, side); n; n = n.parent)
      if (WHOLE.has(n.name) && n.from <= from && n.to >= to) found = n
  return found
}

/** What a link in the text says; null for a mention, a picture, code, or an address given by name. */
function saidBy(state: EditorState, node: SyntaxNode): AskedLink | null {
  const parts = linkParts(node)
  if (parts) {
    if (node.getChild('LinkLabel')) return null
    const words = state.sliceDoc(parts.open.to, parts.close.from)
    const address = parts.url ? state.sliceDoc(parts.url.from, parts.url.to) : ''
    if (address.startsWith('ctws:')) return null
    // The address put where the words go, and none after it: a link that opens nothing.
    if (!address && WEB.test(words)) return { name: '', address: words }
    return { name: words, address: address.replace(/^<(.*)>$/, '$1') }
  }
  if (node.name !== 'URL' && node.name !== 'Autolink') return null
  return { name: '', address: state.sliceDoc(node.from, node.to).replace(/^<(.*)>$/, '$1') }
}

/**
 * Where the link asked for goes: over the link the cursor is in, over the words picked in one line,
 * or at the cursor; after what a link cannot go inside.
 */
export function linkPlace(state: EditorState): Place {
  const { from, to, empty } = state.selection.main
  const whole = wholeAt(state, from, to)
  // Beside `[words](address)` is not in it; beside a bare address is: just typed, it is the one meant.
  const isBare = whole?.name === 'URL' || whole?.name === 'Autolink'
  const beside = empty && !isBare && (from === whole?.from || to === whole?.to)
  if (whole && !beside) {
    const said = saidBy(state, whole)
    const at = said ? { from: whole.from, to: whole.to } : { from: whole.to, to: whole.to }
    return { name: '', address: '', ...said, ...at }
  }
  const lines = empty ? [] : wordsOf(state, from, to)
  const [words] = lines
  if (words && lines.length === 1 && !hasLink(state, words.from, words.to))
    return { name: state.sliceDoc(words.from, words.to), address: '', ...words }
  const around = wholeAt(state, to, to)
  const end = around && around.from < to ? around.to : to
  return { name: '', address: '', from: end, to: end }
}

/**
 * Whether a link can be written where it is asked for: not into a block of code or maths, nor
 * between dollars. Asked for inside `code` in a line, it goes after it.
 */
export function canLink(state: EditorState): boolean {
  const { from, to } = state.selection.main
  return [from, to].every((pos) => !inLiteralBlock(state, pos) && !inLineMaths(state, pos))
}

/** An address that is read as a link with nothing round it, to its last letter. */
const PLAIN = /^https?:\/\/[\w-]+(?:\.[\w-]+)*\.[a-z\d]+(?:\/(?:[\w\-./?=&%#+@]*[a-z\d/])?)?$/i

/** Puts the link in its place: `[name](address)`, or the address alone when it has no name. */
export const putLink =
  ({ name, address }: AskedLink): StateCommand =>
  ({ state, dispatch }) => {
    if (!canLink(state)) return false
    const { from, to } = linkPlace(state)
    let insert = linkText(name, address)
    if (!name) {
      insert = PLAIN.test(address) ? address : `<${address}>`
      // Against a letter it would be one word with it.
      if (/[^\s([{]$/.test(state.sliceDoc(Math.max(0, from - 1), from))) insert = ` ${insert}`
      if (/^[^\s)\]},.;:!?]/.test(state.sliceDoc(to, to + 1))) insert += ' '
    }
    dispatch(
      state.update({
        changes: { from, to, insert },
        selection: EditorSelection.cursor(from + insert.trimEnd().length),
        scrollIntoView: true,
        userEvent: 'input.format',
      }),
    )
    return true
  }
