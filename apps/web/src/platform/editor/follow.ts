import { ends, paired } from '@ctws/core'

/** How alike two lines are, 1 for the same. */
function likeness(a: string, b: string): number {
  if (a === b) return 1
  const { front, back } = ends(a, b)
  return (2 * (front + back)) / (a.length + b.length + 1)
}

/**
 * Where a place in a text is once the text has changed elsewhere: in the same word of the same line,
 * wherever that line is now. A changed line is known by what is left of it. Text all put in ahead
 * of the old moves it whole, though the two begin alike.
 */
export function follow(was: string, now: string, at: number): number {
  if (now.endsWith(`\n${was}`)) return at + now.length - was.length
  const before = was.split('\n')
  const after = now.split('\n')
  const line = was.slice(0, at).split('\n').length - 1
  const text = before[line]!
  const column = at - startOf(before, line)
  const { front, back } = ends(before, after)

  // Among the lines that changed, unless its own did not.
  let to = line
  if (line >= before.length - back) to = line + after.length - before.length
  else if (line >= front) {
    let best = 0
    to = -1
    for (let i = front; i < after.length - back; i++) {
      const alike = likeness(text, after[i]!)
      const isNearer = to < 0 || Math.abs(i - line) < Math.abs(to - line)
      if (alike > best || (alike > 0 && alike === best && isNearer)) [best, to] = [alike, i]
    }
    // Gone: where it was.
    if (to < 0) return Math.min(startOf(after, front), now.length)
  }

  const line2 = after[to]!
  const kept = ends(text, line2)
  if (column <= kept.front) return startOf(after, to) + column
  const fromEnd = Math.min(text.length - column, kept.back)
  return startOf(after, to) + line2.length - fromEnd
}

/** Whether the line a place is on is gone from the text, not only changed or moved. */
export function lineGone(was: string, now: string, at: number): boolean {
  const line = was.slice(0, at).split('\n').length - 1
  const text = was.split('\n')[line]!
  let n = -1
  let mine = false
  let come: string[] = []
  for (const [own, theirs] of paired(was.split('\n'), now.split('\n'))) {
    if (own !== undefined) n += 1
    if (own !== undefined && theirs !== undefined) {
      if (n === line) return false
      // The stretch it changed in ends here.
      if (mine) break
      come = []
    } else if (n === line && own !== undefined) mine = true
    if (own === undefined) come.push(theirs!)
  }
  return !come.some((l) => likeness(text, l) > 0)
}

const startOf = (lines: string[], line: number) =>
  lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0)
