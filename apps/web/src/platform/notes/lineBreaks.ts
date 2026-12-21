import type { Processor } from 'unified'

/** The parts of a Markdown tree this reads: any node, its children, its source text. */
type Node = { type: string; value?: string; children?: Node[] }

/** `<br>`, its attributes if it has any, and whatever its node holds after it. */
const BR = /^\s*<br(\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>\s*([\s\S]*)$/i

/**
 * `<br>` as a line break, the one piece of HTML a note may use: Markdown has no other way to break
 * a line inside a table cell. It becomes Markdown's own break, so no HTML is let through.
 */
export function remarkBr(this: Processor) {
  return (tree: Node) => breakIn(tree, (text) => (this.parse(text) as Node).children ?? [])
}

function breakIn(parent: Node, read: (text: string) => Node[]) {
  const all = parent.children ?? []
  // By index: what is read from under a `<br>` is put after it, and gone through in its turn.
  for (let i = 0; i < all.length; i++) {
    const node = all[i]!
    const br = node.type === 'html' ? BR.exec(node.value ?? '') : null
    if (!br) {
      breakIn(node, read)
      continue
    }
    // Alone on its line, `<br>` opens a block of HTML down to the next blank line, and HTML is
    // dropped: the text in it is the note's, read as Markdown.
    if (br[2]) all.splice(i + 1, 0, ...read(br[2]))
    // With attributes it is HTML like any other, and goes; the text under it is still the note's.
    if (br[1]?.replace('/', '').trim()) continue
    all[i] = { type: 'break' }
    // `<br>` at the end of a line is one break, not one for the tag and one for the line.
    const next = all[i + 1]
    if (next?.type === 'text') next.value = next.value?.replace(/^\r?\n/, '') ?? ''
  }
}
