import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { remarkBr } from './lineBreaks'

/**
 * Which on-demand renderers a note needs, answered before any is loaded. It parses with the same
 * `remark-math` and `remark-gfm`, and reads under a `<br>`, as the renderer does, because a regex
 * would disagree with them.
 */
type NoteFeatures = {
  /** `$...$` or `$$...$$`, as `remark-math` reads it. */
  math: boolean
  mermaid: boolean
  /** A fence with any other language on it. */
  highlight: boolean
  /**
   * More than can be drawn: things inside things without end, which overflow the code that draws
   * them and take the page down with it, or a table that a few letters make millions of cells of.
   * It is shown as it is written.
   */
  tooMuch: boolean
}

/** How deep a note may go, a quote in a quote or a list in a list, and its tables' cells in all. */
const DEEPEST = 100
const MOST_CELLS = 20_000

export const MERMAID_LANG = 'mermaid'

const scanner = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkBr)

type ScanNode = {
  type: string
  lang?: string | null
  align?: unknown[]
  children?: ScanNode[]
}

const NOTHING: NoteFeatures = { math: false, mermaid: false, highlight: false, tooMuch: false }

export function noteFeatures(source: string | null | undefined): NoteFeatures {
  const found = { ...NOTHING }
  if (!source) return found
  let level: ScanNode[]
  try {
    level = [scanner.runSync(scanner.parse(source)) as unknown as ScanNode]
  } catch {
    // Some thousands deep, it overflows the reading of it.
    return { ...NOTHING, tooMuch: true }
  }
  let cells = 0
  // Level by level and not by a function that calls itself, which the same notes would overflow.
  for (let depth = 0; level.length > 0; depth++) {
    for (const node of level) {
      if (node.type === 'math' || node.type === 'inlineMath') found.math = true
      // A short row is filled up to the width of the table.
      else if (node.type === 'table') cells += node.align!.length * node.children!.length
      else if (node.type === 'code') {
        const lang = node.lang?.trim().toLowerCase()
        // A fence with no language stays plain: highlight.js would guess.
        if (lang === MERMAID_LANG) found.mermaid = true
        else if (lang) found.highlight = true
      }
    }
    if (depth > DEEPEST || cells > MOST_CELLS) return { ...NOTHING, tooMuch: true }
    level = level.flatMap((node) => node.children ?? [])
  }
  return found
}
