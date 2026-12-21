/** The parts of a Markdown tree this reads: any node, its children, its source text. */
type Node = { type: string; value?: string; children?: Node[] }

const BR = /^<br\s*\/?>$/i

/**
 * `<br>` as a line break, the one piece of HTML a note may use: Markdown has no other way to break
 * a line inside a table cell. It becomes Markdown's own break, so no HTML is let through.
 */
export function remarkBr() {
  return (tree: Node) => breakIn(tree)
}

function breakIn(parent: Node) {
  parent.children?.forEach((node, i, all) => {
    if (node.type !== 'html' || !BR.test(node.value?.trim() ?? '')) return breakIn(node)
    all[i] = { type: 'break' }
    // `<br>` at the end of a line is one break, not one for the tag and one for the line.
    const next = all[i + 1]
    if (next?.type === 'text') next.value = next.value?.replace(/^\r?\n/, '') ?? ''
  })
}
