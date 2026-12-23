/** Items compared with items at the most for the table below, which takes that many numbers. */
const MOST = 1_000_000

/** Items that one list may have and the other not, for the search over it to go on. */
const MOST_APART = 3000

/** The steps a search over long lists may still take; one is shared by the searches of a call. */
export type Effort = { left: number }
export const effort = (): Effort => ({ left: 30_000_000 })

/** How many of the first `most` items two sequences share from the front, or from the back. */
function shared(a: ArrayLike<string>, b: ArrayLike<string>, most: number, fromBack = false) {
  let n = 0
  while (n < most && (fromBack ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])) n++
  return n
}

/** What two sequences share at the front, then at the back, no item counted twice. */
export function ends(a: ArrayLike<string>, b: ArrayLike<string>) {
  const most = Math.min(a.length, b.length)
  const front = shared(a, b, most)
  return { front, back: shared(a, b, most - front, true) }
}

type Pair = [string | undefined, string | undefined]

/**
 * Two lists side by side: as many equal ones paired as can be, the rest each alone. Long lists
 * that differ in too much to be worth the search have none paired.
 */
export function paired(a: string[], b: string[], spent = effort()): Pair[] {
  const alone = (): Pair[] => [
    ...a.map((l): Pair => [l, undefined]),
    ...b.map((l): Pair => [undefined, l]),
  ]
  if (a.length === 0 || b.length === 0) return alone()
  if (a.length * b.length > MOST) return searched(a, b, spent) ?? alone()
  const width = b.length + 1
  // How many can still be paired from line i of the one and j of the other on.
  const left = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      left[i * width + j] =
        a[i] === b[j]
          ? left[(i + 1) * width + j + 1]! + 1
          : Math.max(left[(i + 1) * width + j]!, left[i * width + j + 1]!)
  const out: Pair[] = []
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

/**
 * The same, found by how far the two are apart (Myers): soon for long lists that are nearly
 * alike. Null where they are further apart than `MOST_APART`, or `spent` runs out.
 */
function searched(a: string[], b: string[], spent: Effort): Pair[] | null {
  const had = new Set(b)
  const only = a.reduce((n, item) => (had.has(item) ? n : n + 1), 0)
  if (only > MOST_APART || Math.abs(a.length - b.length) > MOST_APART) return null
  const most = Math.min(MOST_APART, a.length + b.length)
  /** The furthest place in `a` reached on each diagonal, `a` place less `b` place. */
  const reach = new Int32Array(2 * most + 3)
  const mid = most + 1
  const steps: Int32Array[] = []
  for (let d = 0; d <= most; d++) {
    spent.left -= d + 1
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && reach[mid + k - 1]! < reach[mid + k + 1]!)
      let x = down ? reach[mid + k + 1]! : reach[mid + k - 1]! + 1
      const from = x
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++
      spent.left -= x - from
      reach[mid + k] = x
      if (x >= a.length && x - k >= b.length) return walkedBack(a, b, steps)
    }
    if (spent.left < 0) return null
    steps.push(reach.slice(mid - d, mid + d + 1))
  }
  return null
}

function walkedBack(a: string[], b: string[], steps: Int32Array[]): Pair[] {
  const out: Pair[] = []
  let [x, y] = [a.length, b.length]
  for (let d = steps.length; d > 0; d--) {
    const before = steps[d - 1]!
    const at = (k: number) => before[k + d - 1]!
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const px = at(down ? k + 1 : k - 1)
    const py = px - (down ? k + 1 : k - 1)
    while (x > (down ? px : px + 1)) out.push([a[--x], b[--y]])
    out.push(down ? [undefined, b[py]] : [a[px], undefined])
    ;[x, y] = [px, py]
  }
  while (x > 0) out.push([a[--x], b[--y]])
  return out.reverse()
}
