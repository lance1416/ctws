/** Which editor's save this is, and its number among that editor's: `<editor>:<n>`. */
export const SAVE_HEADER = 'x-ctws-save'
const SAVE = /^([A-Za-z0-9_-]{8,64}):([1-9]\d{0,14})$/

const KEPT_MS = 10 * 60_000
/** Editors remembered for one account, so that none takes another's room, and for all together. */
const KEPT = { each: 500, all: 20_000 }

/**
 * Keeps one editor's saves of a thing in the order it made them, not the order they arrive: one
 * its page called back can still get here after the one sent in its place. A save with a lower
 * number than one already written is not written, and is answered with what is stored. Nor is one
 * with the same number: it is the same save again, its answer lost, and what was written on the
 * thing since is not its to replace.
 *
 * Only this process knows the numbers, and not for long: the two requests are moments apart. A
 * header that is not one is not heeded.
 */
export function saveOrder(clock: () => Date, most = KEPT) {
  const written = numbers(clock, most)
  /** The end of the line of writes of each, while there is one. */
  const writing = new Map<string, Promise<unknown>>()

  return function inOrder<T>(
    header: string | string[] | undefined,
    account: string,
    thing: string,
    /** Given the number of this editor's last save written, where there is one. */
    write: (last?: number) => Promise<T>,
    stored: () => Promise<T>,
  ): Promise<T> {
    const save = typeof header === 'string' ? SAVE.exec(header) : null
    if (!save) return write()
    const key = `${thing}/${save[1]}`
    const n = Number(save[2])
    // One at a time, so that a number counts once its write has committed and not before.
    const turn = (writing.get(key) ?? Promise.resolve()).then(async () => {
      const last = written.last(account, key)
      if (last !== undefined && n <= last) return stored()
      const result = await write(last)
      written.keep(account, key, n)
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

/** The highest number written of each thing and editor, held by account. */
function numbers(clock: () => Date, most: typeof KEPT) {
  /** Each account's, oldest written first; an account with none is not held. */
  const accounts = new Map<string, Map<string, { n: number; at: number }>>()
  let held = 0

  const drop = (account: string, key: string) => {
    const own = accounts.get(account)!
    own.delete(key)
    held--
    if (own.size === 0) accounts.delete(account)
  }
  const oldest = (own: Map<string, unknown>) => own.keys().next().value!

  return {
    last(account: string, key: string): number | undefined {
      const before = clock().getTime() - KEPT_MS
      for (const [name, own] of accounts)
        for (const [k, { at }] of own) {
          if (at >= before) break
          drop(name, k)
        }
      return accounts.get(account)?.get(key)?.n
    },
    keep(account: string, key: string, n: number): void {
      if (accounts.get(account)?.has(key)) drop(account, key)
      const own = accounts.get(account) ?? new Map<string, { n: number; at: number }>()
      accounts.set(account, own.set(key, { n, at: clock().getTime() }))
      held++
      if (own.size > most.each) drop(account, oldest(own))
      if (held <= most.all) return
      const [name, largest] = [...accounts].reduce((a, b) => (b[1].size > a[1].size ? b : a))
      drop(name, oldest(largest))
    },
  }
}
