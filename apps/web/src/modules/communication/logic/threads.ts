import type { NamedParty, ThreadRow } from '@ctws/contracts'
import { untitledThread } from '@ctws/core'

/** A thread's title: its own, else what it was and who with, "Call with Lena". */
export const titleOf = (
  thread: Pick<ThreadRow, 'title' | 'titleChannel'>,
  party: NamedParty | null,
): string => thread.title ?? untitledThread(thread.titleChannel, party)

export type Fold = { open: string } | { line: string } | { more: string[] }

/** More than this many folded in a row become one "N more messages" line. */
const RUN = 3

/**
 * A thread's messages as they are drawn, oldest first: the first and the latest open, and any
 * asked for; the rest a line each, except that a run of more than three folds into one line but
 * for its last two.
 */
export function foldMessages(
  ids: readonly string[],
  opened: ReadonlySet<string> = new Set(),
): Fold[] {
  const out: Fold[] = []
  let run: string[] = []
  const endRun = () => {
    if (run.length > RUN)
      out.push({ more: run.slice(0, -2) }, ...run.slice(-2).map((line) => ({ line })))
    else out.push(...run.map((line) => ({ line })))
    run = []
  }
  ids.forEach((id, i) => {
    if (i === 0 || i === ids.length - 1 || opened.has(id)) {
      endRun()
      out.push({ open: id })
    } else run.push(id)
  })
  return out
}
