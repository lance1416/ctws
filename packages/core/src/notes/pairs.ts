/** Items compared with items at the most: over it, none between the first and last change are paired. */
const MOST = 1_000_000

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

/** Two lists side by side: as many equal ones paired as can be, the rest each alone. */
export function paired(a: string[], b: string[]): [string | undefined, string | undefined][] {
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
