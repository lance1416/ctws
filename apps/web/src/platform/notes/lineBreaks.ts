import type { Processor } from 'unified'

/** The parts of a Markdown tree this reads: any node, its children, its source text. */
type Node = { type: string; value?: string; children?: Node[] }

/** `<br>` and its attributes if it has any, at the start of what is left of its node. */
const BR = /\s*<br(\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>\s*/iy

/**
 * How many letters a note may have read again from under its `<br>`s. Each reads all that is under
 * it, so a long run of them with headings between would be read for minutes; the rest is words.
 */
const MOST_AGAIN = 500_000

/**
 * `<br>` as a line break, the one piece of HTML a note may use: Markdown has no other way to break
 * a line inside a table cell. It becomes Markdown's own break, so no HTML is let through.
 */
export function remarkBr(this: Processor) {
  return (tree: Node) => {
    let left = MOST_AGAIN
    breakIn(tree, (text) => {
      left -= text.length
      if (left < 0) return [{ type: 'paragraph', children: [{ type: 'text', value: text }] }]
      return (this.parse(text) as Node).children ?? []
    })
  }
}

/** The `<br>`s an HTML node starts with, each a break unless it has attributes, and what follows. */
function leadingBreaks(html: string): { breaks: Node[]; under: string } | null {
  const breaks: Node[] = []
  let at = 0
  for (;;) {
    BR.lastIndex = at
    const br = BR.exec(html)
    if (!br) break
    at = BR.lastIndex
    // With attributes it is HTML like any other, and goes; the text under it is still the note's.
    if (!br[1]?.replace('/', '').trim()) breaks.push({ type: 'break' })
  }
  return at > 0 ? { breaks, under: html.slice(at) } : null
}

function breakIn(parent: Node, read: (text: string) => Node[]) {
  if (!parent.children) return
  const out: Node[] = []
  // What is still to come, the next one last: what is read from under a `<br>` takes its turn.
  const rest = parent.children.reverse()
  let node
  while ((node = rest.pop())) {
    const found = node.type === 'html' ? leadingBreaks(node.value ?? '') : null
    if (!found) {
      breakIn(node, read)
      out.push(node)
      continue
    }
    // Alone on its line, `<br>` opens a block of HTML down to the next blank line, and HTML is
    // dropped: the text in it is the note's, read as Markdown.
    if (found.under) rest.push(...read(found.under).reverse())
    out.push(...found.breaks)
    // `<br>` at the end of a line is one break, not one for the tag and one for the line.
    const next = rest.at(-1)
    if (found.breaks.length > 0 && next?.type === 'text')
      next.value = next.value?.replace(/^\r?\n/, '') ?? ''
  }
  parent.children = out
}
