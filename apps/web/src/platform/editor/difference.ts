import { ends } from './follow'

/** Lines compared with lines at the most: over it, all between the first and last change is one. */
const MOST = 1_000_000

type Change = { from: number; to: number; insert: string }

/**
 * The changes that make one text the other, line by line and no wider than they are, so what was
 * written around them (the undo of it, above all) keeps its place.
 */
export function difference(was: string, now: string): Change[] {
  const a = was.split('\n')
  const b = now.split('\n')
  const { front, back } = ends(a, b)
  const changes: Change[] = []
  let at = a.slice(0, front).reduce((n, line) => n + line.length + 1, 0)
  let gone: string[] = []
  let come: string[] = []
  // Each line with its end; the last has none, so a change that takes it in gives back its own.
  const put = () => {
    if (gone.length === 0 && come.length === 0) return
    const old = gone.map((l) => `${l}\n`).join('')
    const next = come.map((l) => `${l}\n`).join('')
    const same = ends(old, next)
    let from = at + same.front
    let to = at + old.length - same.back
    let insert = next.slice(same.front, next.length - same.back)
    if (to > was.length) {
      from--
      to--
      if (insert) insert = `\n${insert.slice(0, -1)}`
    }
    changes.push({ from, to, insert })
    at += old.length
    gone = []
    come = []
  }
  for (const [mine, theirs] of paired(
    a.slice(front, a.length - back),
    b.slice(front, b.length - back),
  )) {
    if (mine !== undefined && theirs !== undefined) {
      put()
      at += mine.length + 1
    } else if (mine !== undefined) gone.push(mine)
    else if (theirs !== undefined) come.push(theirs)
  }
  put()
  return changes
}

/** Two lists of lines side by side: as many equal ones paired as can be, the rest each alone. */
function paired(a: string[], b: string[]): [string | undefined, string | undefined][] {
  const alone: [string | undefined, string | undefined][] = [
    ...a.map((l): [string, undefined] => [l, undefined]),
    ...b.map((l): [undefined, string] => [undefined, l]),
  ]
  if (a.length === 0 || b.length === 0 || a.length * b.length > MOST) return alone
  const width = b.length + 1
  // How many can still be paired from line i of the one and j of the other on.
  const left = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      left[i * width + j] =
        a[i] === b[j]
          ? left[(i + 1) * width + j + 1]! + 1
          : Math.max(left[(i + 1) * width + j]!, left[i * width + j + 1]!)
  const out: typeof alone = []
  let [i, j] = [0, 0]
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) out.push([a[i++], b[j++]])
    else if (
      j >= b.length ||
      (i < a.length && left[(i + 1) * width + j]! >= left[i * width + j + 1]!)
    )
      out.push([a[i++], undefined])
    else out.push([undefined, b[j++]])
  }
  return out
}
