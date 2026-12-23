import { ends, paired } from '@ctws/core'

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
