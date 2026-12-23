import { ends } from './pairs'

/**
 * Which lines of a rewritten stretch are which: old lines `i0` to `i1` are now lines `j0` to `j1`.
 * A line changed is one and one; a line added or taken away has none on the other side.
 */
export type Stretch = { i0: number; i1: number; j0: number; j1: number; isWhole?: boolean }

/** How far from where it was a line is looked for, past what the number of lines changed by. */
const AFAR = 10
/** Over this many places to weigh, the lines are not told apart. */
const MOST = 200_000
/** One and one, one and none, none and one. */
const STEPS = [
  [1, 1],
  [1, 0],
  [0, 1],
] as const

/** The words of a line, each letter of a script that writes none apart, and how often each is. */
type Words = Map<string, number>
const WORD =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|(?:(?!\p{Script=Han})[\p{L}\p{N}\p{M}])+/gu
function wordsIn(text: string): Words {
  const words: Words = new Map()
  for (const w of text.match(WORD) ?? []) words.set(w, (words.get(w) ?? 0) + 1)
  return words
}
function inBoth(a: Words, b: Words): number {
  const [few, many] = a.size < b.size ? [a, b] : [b, a]
  let n = 0
  for (const [word, times] of few) n += Math.min(times, many.get(word) ?? 0)
  return n
}

/** How alike two lines are at their ends, up to a half, their line ends aside. */
function likeness(one: string, two: string): number {
  const [a, b] = [one.replace('\n', ''), two.replace('\n', '')]
  const { front, back } = ends(a, b)
  return (front + back) / (a.length + b.length + 1)
}
/** Over this likeness, or with a word in common, a line is taken to be another one changed. */
const ALIKE = 0.2

/** An old line and a new one that have a word the one kept from the other. */
export type Link = readonly [number, number]

/**
 * Lines taken away and lines put in at one place may be told in either order: each is put next to
 * the lines it shares words with, so that one that shares none is not taken in between them.
 */
function ordered(steps: Stretch[], links: Link[]): Stretch[] {
  const [news, olds] = [new Map<number, number[]>(), new Map<number, number[]>()]
  for (const [i, j] of links) {
    news.set(i, [...(news.get(i) ?? []), j])
    olds.set(j, [...(olds.get(j) ?? []), i])
  }
  /** 0 for words shared with a line before `from`, 2 with one from `to` on, else 1. */
  const side = (shared: number[] | undefined, from: number, to: number) =>
    shared?.some((n) => n < from) ? 0 : shared?.some((n) => n >= to) ? 2 : 1
  const out: Stretch[] = []
  let run: Stretch | null = null
  const flush = () => {
    if (!run) return
    const { i0, i1, j0, j1 } = run
    for (let i = i0, j = j0; i < i1 || j < j1;) {
      if (j < j1 && (i === i1 || side(olds.get(j), i0, i1) < side(news.get(i), j0, j1)))
        out.push({ i0: i, i1: i, j0: j, j1: ++j })
      else out.push({ i0: i, i1: ++i, j0: j, j1: j })
    }
    run = null
  }
  for (const s of steps) {
    if (s.i0 === s.i1 || s.j0 === s.j1) {
      run ??= { ...s }
      ;[run.i1, run.j1] = [s.i1, s.j1]
    } else {
      flush()
      out.push(s)
    }
  }
  flush()
  return out
}

/** Stretches as one from each to the last that a kept word takes it to. */
function linked(found: Stretch[], links: Link[]): Stretch[] {
  const [ofOld, ofNew]: number[][] = [[], []]
  found.forEach((s, n) => {
    for (let i = s.i0; i < s.i1; i++) ofOld![i] = n
    for (let j = s.j0; j < s.j1; j++) ofNew![j] = n
  })
  const reach = found.map((_, n) => n)
  for (const [i, j] of links) {
    const [a, b] = [ofOld![i]!, ofNew![j]!]
    const [first, last] = a < b ? [a, b] : [b, a]
    reach[first] = Math.max(reach[first]!, last)
  }
  const out: Stretch[] = []
  let end = -1
  found.forEach((s, n) => {
    if (n > end) out.push(s)
    else {
      const { i0, j0 } = out.at(-1)!
      out[out.length - 1] = { i0, i1: s.i1, j0, j1: s.j1 }
    }
    end = Math.max(end, reach[n]!)
  })
  return out
}

/**
 * Lines that have nothing to do with what is in their place: as many for as many are each the one
 * changed, and else they are one stretch, written over whole, so that what another writer adds
 * above or below stays there.
 */
function apart(run: Stretch): Stretch[] {
  const [a, b] = [run.i1 - run.i0, run.j1 - run.j0]
  if (a !== b && a > 0 && b > 0) return [{ ...run, isWhole: true }]
  const [da, db] = [a && 1, b && 1]
  return Array.from({ length: Math.max(a, b) }, (_, n) => {
    const [i0, j0] = [run.i0 + n * da, run.j0 + n * db]
    return { i0, i1: i0 + da, j0, j1: j0 + db }
  })
}

/**
 * The stretches that make up the change, in order: each line with the one it has most words from,
 * and lines that words went between as one, a line divided or joined among them. One stretch of
 * everything where there are too many lines to weigh.
 */
export function aligned(was: string[], now: string[], links: Link[]): Stretch[] {
  const [k, m] = [was.length, now.length]
  const whole = [{ i0: 0, i1: k, j0: 0, j1: m }]
  if (k === 0 || m === 0 || (k === 1 && m === 1)) return whole
  const [low, high] = [Math.min(0, m - k) - AFAR, Math.max(0, m - k) + AFAR]
  const width = high - low + 1
  if ((k + 1) * width > MOST) return whole

  const [old, next] = [was.map(wordsIn), now.map(wordsIn)]
  /** What it is worth to take old line `i` for new line `j`: nothing where they are apart. */
  const worth = (i: number, j: number): number => {
    const [shared, alike] = [inBoth(old[i]!, next[j]!), likeness(was[i]!, now[j]!)]
    return shared > 0 || alike > ALIKE ? shared + alike + 0.001 : 0
  }

  // The best worth from old line i and new line j on, and the step that has it.
  const best = new Float64Array((k + 1) * width).fill(-Infinity)
  const step = new Uint8Array((k + 1) * width)
  const at = (i: number, j: number) => i * width + j - i - low
  const isIn = (i: number, j: number) => j - i >= low && j - i <= high && j >= 0 && j <= m
  for (let i = k; i >= 0; i--)
    for (let j = Math.min(m, i + high); j >= Math.max(0, i + low); j--) {
      if (i === k && j === m) {
        best[at(i, j)] = 0
        continue
      }
      STEPS.forEach(([a, b], s) => {
        if (i + a > k || j + b > m || !isIn(i + a, j + b)) return
        const rest = best[at(i + a, j + b)]!
        if (rest === -Infinity) return
        const value = a && b ? worth(i, j) : 0
        if (value + rest > best[at(i, j)]!) {
          best[at(i, j)] = value + rest
          step[at(i, j)] = s
        }
      })
    }

  const paths: Stretch[] = []
  for (let i = 0, j = 0; i < k || j < m;) {
    const [a, b] = STEPS[step[at(i, j)]!]!
    // Lines with nothing to do with each other are one taken away and one put in.
    if (!a || !b || worth(i, j) > 0) paths.push({ i0: i, i1: i + a, j0: j, j1: j + b })
    else paths.push({ i0: i, i1: i + a, j0: j, j1: j }, { i0: i + a, i1: i + a, j0: j, j1: j + b })
    i += a
    j += b
  }
  const steps = ordered(paths, links)

  const found: Stretch[] = []
  /** The lines since the last that no word joins to any. */
  let run: Stretch | null = null
  for (const s of linked(steps, links)) {
    if (s.i0 === s.i1 || s.j0 === s.j1) {
      run ??= { ...s }
      ;[run.i1, run.j1] = [s.i1, s.j1]
    } else {
      if (run) found.push(...apart(run))
      run = null
      found.push(s)
    }
  }
  if (run) found.push(...apart(run))
  return found
}
