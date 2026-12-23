import { ends, paired } from '@ctws/core'
import { touched } from './ownText'

type Change = { from: number; to: number; insert: string }

/** Words of Latin letters and numbers whole, and every other character alone. */
const WORDS = /[\p{Script=Latin}\p{N}\p{M}_]+|[\s\S]/gu

/**
 * The changes that make one text the other, line by line and by words in a line, no wider than
 * they are, so what was written around them (the undo of it, above all) keeps its place. A change
 * that may as well be told a little before or after, as with a word put in between two spaces, is
 * where it leaves the text written here, `own`, whole.
 */
export function difference(
  was: string,
  now: string,
  own: readonly { from: number; to: number }[] = [],
): Change[] {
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
    for (const { from, to, insert } of byWords(old, next)) {
      if (at + to <= was.length) changes.push({ from: at + from, to: at + to, insert })
      else
        changes.push({
          from: at + from - 1,
          to: at + to - 1,
          insert: insert && `\n${insert.slice(0, -1)}`,
        })
    }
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
  if (own.length === 0) return changes
  let before = 0
  return changes.map((change, i) => {
    const moved = clearOf(own, was, change, before, changes[i + 1]?.from ?? was.length)
    before = moved.to
    return moved
  })
}

/** What makes the one stretch of lines the other, each change trimmed to what differs. */
function byWords(old: string, next: string): Change[] {
  const out: Change[] = []
  let at = 0
  let gone = ''
  let come = ''
  const put = () => {
    if (gone === '' && come === '') return
    const { front, back } = ends(gone, come)
    out.push({
      from: at + front,
      to: at + gone.length - back,
      insert: come.slice(front, come.length - back),
    })
    at += gone.length
    gone = ''
    come = ''
  }
  const [a, b] = [old.match(WORDS) ?? [], next.match(WORDS) ?? []]
  for (const [mine, theirs] of old && next ? paired(a, b) : [[old, next] as const]) {
    if (mine === theirs && mine !== undefined) {
      put()
      at += mine.length
    } else {
      gone += mine ?? ''
      come += theirs ?? ''
    }
  }
  put()
  return out
}

/** How far a change is looked for another place for. */
const MOST = 200

/**
 * The same change, told between `least` and `most` where it touches the fewest characters of `own`,
 * and nearest to where it was. Only one that puts in, or only takes away, can be told elsewhere.
 */
function clearOf(
  own: readonly { from: number; to: number }[],
  was: string,
  change: Change,
  least: number,
  most: number,
): Change {
  let best = change
  let fewest = touched(own, change.from, change.to)
  if (change.insert !== '' && change.from !== change.to) return change
  for (const step of [-1, 1] as const) {
    let { from, to, insert } = change
    for (let n = 0; n < MOST && fewest > 0; n++) {
      if (step < 0 ? from <= least : to >= most) break
      // The character passed over is the one at the other end of what goes in or out.
      const passed = step < 0 ? was[from - 1]! : was[to]!
      const text = insert || was.slice(from, to)
      if (passed !== (step < 0 ? text.at(-1) : text[0])) break
      if (insert) insert = step < 0 ? passed + insert.slice(0, -1) : insert.slice(1) + passed
      from += step
      to += step
      const n2 = touched(own, from, to)
      if (n2 < fewest) [best, fewest] = [{ from, to, insert }, n2]
    }
  }
  return best
}
