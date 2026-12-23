/** Which editor's save this is, and its number among that editor's: `<editor>:<n>`. */
export const SAVE_HEADER = 'x-ctws-save'
const SAVE = /^([A-Za-z0-9_-]{8,64}):([1-9]\d{0,14})$/

const KEPT_MS = 10 * 60_000
const KEPT_MOST = 5000

/**
 * Keeps one editor's saves of a thing in the order it made them, not the order they arrive: one
 * its page called back can still get here after the one sent in its place. A save with a lower
 * number than one already written is not written, and is answered with what is stored.
 *
 * Only this process knows the numbers, and not for long: the two requests are moments apart. A
 * header that is not one is not heeded.
 */
export function saveOrder(clock: () => Date, most = KEPT_MOST) {
  /** The highest number written, oldest written first. */
  const written = new Map<string, { n: number; at: number }>()
  /** The end of the line of writes of each, while there is one. */
  const writing = new Map<string, Promise<unknown>>()

  const forgetOld = () => {
    const before = clock().getTime() - KEPT_MS
    for (const [key, { at }] of written) {
      if (at >= before) return
      written.delete(key)
    }
  }

  return function inOrder<T>(
    header: string | string[] | undefined,
    thing: string,
    write: () => Promise<T>,
    stored: () => Promise<T>,
  ): Promise<T> {
    const save = typeof header === 'string' ? SAVE.exec(header) : null
    if (!save) return write()
    const key = `${thing}/${save[1]}`
    const n = Number(save[2])
    // One at a time, so that a number counts once its write has committed and not before.
    const turn = (writing.get(key) ?? Promise.resolve()).then(async () => {
      forgetOld()
      const last = written.get(key)
      if (last && n < last.n) return stored()
      const result = await write()
      written.delete(key)
      written.set(key, { n, at: clock().getTime() })
      if (written.size > most) written.delete(written.keys().next().value!)
      return result
    })
    // A refused write lets the next one through all the same.
    const over = turn.then(
      () => {},
      () => {},
    )
    writing.set(key, over)
    void over.then(() => {
      if (writing.get(key) === over) writing.delete(key)
    })
    return turn
  }
}
