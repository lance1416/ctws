const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

/** A stretch of a text, end exclusive. */
type Span = { start: number; end: number }

/**
 * Where `text` is Markdown code, in order: fenced blocks, an unclosed one to the end, and spans
 * between two runs of as many backticks in one paragraph. A link written there is only text.
 */
export function codeIn(text: string): Span[] {
  if (!text.includes('`') && !text.includes('~~~')) return []
  const blocks: Span[] = []
  /** Backtick runs outside a block, each with the paragraph it is in. */
  const runs: { at: number; length: number; paragraph: number }[] = []
  let fence: { mark: string; start: number } | null = null
  let paragraph = 0
  let at = 0
  for (const line of text.split('\n')) {
    const end = at + line.length
    const [, mark = '', after = ''] = FENCE.exec(line) ?? []
    if (fence) {
      if (mark.startsWith(fence.mark) && after.trim() === '') {
        blocks.push({ start: fence.start, end })
        fence = null
      }
    } else if (mark && !(mark[0] === '`' && after.includes('`'))) {
      fence = { mark, start: at }
      paragraph += 1
    } else if (line.trim() === '') {
      paragraph += 1
    } else {
      for (const run of line.matchAll(/`+/g)) {
        runs.push({ at: at + run.index, length: run[0].length, paragraph })
      }
    }
    at = end + 1
  }
  if (fence) blocks.push({ start: fence.start, end: text.length })

  // For each run, the next as long in its paragraph: looked up from the end, each run once.
  const next = new Map<string, number>()
  const closes = runs.map(() => -1)
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const key = `${runs[i]!.paragraph}:${runs[i]!.length}`
    closes[i] = next.get(key) ?? -1
    next.set(key, i)
  }
  const spans: Span[] = []
  for (let i = 0; i < runs.length; i += 1) {
    const { at: start } = runs[i]!
    const close = closes[i]!
    if (close < 0 || isEscaped(text, start)) continue
    spans.push({ start, end: runs[close]!.at + runs[close]!.length })
    i = close
  }
  return [...blocks, ...spans].sort((a, b) => a.start - b.start)
}

/** Whether a `\` that is not itself escaped stands before `at`. */
function isEscaped(text: string, at: number): boolean {
  let before = 0
  while (text[at - 1 - before] === '\\') before += 1
  return before % 2 === 1
}
