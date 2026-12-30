/** One unticked item of a Markdown checklist: its line, from 0, and its words. */
export type OpenItem = { line: number; text: string }

// `- [ ] words`, with `*` or `+` for the dash, indented or not, and an ordered `1.` too.
const ITEM = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*\S)\s*$/
const FENCE = /^\s*(```|~~~)/

/** Each line, with whether it sits inside a fenced code block, where a `[ ]` is only text. */
function* lines(body: string): Generator<{ at: number; line: string; code: boolean }> {
  let fence: string | null = null
  const all = body.split('\n')
  for (const [at, line] of all.entries()) {
    const opens = FENCE.exec(line)?.[1]
    if (fence === null && opens) {
      fence = opens
      yield { at, line, code: true }
      continue
    }
    if (fence !== null) {
      if (line.trim().startsWith(fence)) fence = null
      yield { at, line, code: true }
      continue
    }
    yield { at, line, code: false }
  }
}

/** The checklist items of `body`, ticked or not, in order. */
function items(body: string, ticked: boolean): OpenItem[] {
  const out: OpenItem[] = []
  for (const { at, line, code } of lines(body)) {
    if (code) continue
    const m = ITEM.exec(line)
    if (m && (m[2] !== ' ') === ticked) out.push({ line: at, text: m[4]! })
  }
  return out
}

/** The checklist items of `body` not yet ticked, in order. */
export const openItems = (body: string): OpenItem[] => items(body, false)

/**
 * The line `item` is on now: its own when its words are still there, else the one with those
 * words, wherever an edit since has moved it. Null when there is no such item, or more than one
 * and none of them at its line: guessing could take the wrong one.
 */
function lineOf(among: readonly OpenItem[], item: OpenItem): number | null {
  const same = among.filter((o) => o.text === item.text)
  const found = same.find((o) => o.line === item.line) ?? (same.length === 1 ? same[0] : null)
  return found?.line ?? null
}

/** `body` with its line `at` changed. */
const withLine = (body: string, at: number, change: (line: string) => string) =>
  body
    .split('\n')
    .map((line, i) => (i === at ? change(line) : line))
    .join('\n')

/** `body` with one open item ticked, or a ticked one open again. Null when it is not found. */
export function tickItem(body: string, item: OpenItem, done = true): string | null {
  const at = lineOf(items(body, !done), item)
  if (at === null) return null
  return withLine(body, at, (line) =>
    line.replace(
      ITEM,
      (_, a: string, _box, b: string, words: string) => `${a}${done ? 'x' : ' '}${b}${words}`,
    ),
  )
}

/**
 * `body` with `link`, the mention of the task made of an open item, after its words. As it was when
 * the item has it already; null when the item is not found.
 */
export function mentionAfterItem(body: string, item: OpenItem, link: string): string | null {
  const text = `${item.text} ${link}`
  if (lineOf(openItems(body), { ...item, text }) !== null) return body
  const at = lineOf(openItems(body), item)
  return at === null ? null : withLine(body, at, (line) => `${line.trimEnd()} ${link}`)
}
