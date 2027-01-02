/** How long after its answer, a write of this page may still be what took a task off a list. */
const DRAWN_MS = 2_000
/** And while a write still waits for the lists to be read again. */
const READ_MS = 30_000

let at = -Infinity

/**
 * Marks a write that can take a task off the list it is in: a list that has lost one just after it
 * lost it to the person, and otherwise to somebody else.
 */
export function takesOff<T>(write: Promise<T>): Promise<T> {
  const mark = () => void (at = performance.now())
  mark()
  write.then(mark, mark)
  return write
}

/** Whether what has just left a list was taken off it by this page. */
export const isTakenHere = (isWriting: boolean): boolean =>
  performance.now() - at < (isWriting ? READ_MS : DRAWN_MS)
