/** The last write of each key that has not been answered yet. */
const last = new Map<string, Promise<unknown>>()

/**
 * Sends a write after the one of the same key before it is answered, so of two quick ones the last
 * is the one kept; one that failed holds nothing up. For a write whose key is in what it is given:
 * where a hook is of one thing, its mutation's `scope` says the same.
 */
export function inTurn<T>(key: string, send: () => Promise<T>): Promise<T> {
  const turn = (last.get(key) ?? Promise.resolve()).then(send)
  const done = () => {
    if (last.get(key) === answered) last.delete(key)
  }
  const answered: Promise<void> = turn.then(done, done)
  last.set(key, answered)
  return turn
}

/** Whether a newer write of the key waits or is on its way: an older one's failure says nothing. */
export const newerWaits = (key: string) => last.has(key)
