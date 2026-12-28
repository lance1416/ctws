import type { Channel, ThreadRow } from '@ctws/contracts'
import { shortDay } from '../../../platform/time/dates'
import { followUpLine } from './followUp'

/** A name's first word; a Chinese name is said whole. */
const firstName = (name: string) =>
  /\p{Script=Han}/u.test(name) ? name.trim() : (name.trim().split(/\s+/)[0] ?? name)

const UNTITLED: Record<Channel, (name: string) => string> = {
  email: (n) => `Email with ${n}`,
  call: (n) => `Call with ${n}`,
  message: (n) => `Messages with ${n}`,
  in_person: (n) => `Met ${n}`,
  other: (n) => `With ${n}`,
}

/** A thread's title: its own, else what it was and who with, "Call with Lena". */
export function titleOf(
  thread: Pick<ThreadRow, 'title' | 'titleChannel'>,
  withName: string | null,
): string {
  if (thread.title) return thread.title
  return withName ? UNTITLED[thread.titleChannel](firstName(withName)) : 'No subject'
}

/** The default title for a message with no subject: what the subject field shows greyed. */
export const untitled = (channel: Channel, withName: string | null) =>
  withName && channel !== 'email' ? UNTITLED[channel](firstName(withName)) : ''

export type RowState = {
  kind: 'late' | 'awaiting' | 'yourTurn'
  words: string
  /** The day its words end with. */
  day?: string
}

/** How a thread stands, said in its State column; null when there is nothing to say. */
export function rowState(
  thread: { awaiting: { followUpOn: string | null } | null; yourTurn: boolean },
  today: string,
): RowState | null {
  const { awaiting } = thread
  if (awaiting) {
    const on = awaiting.followUpOn
    return on !== null && on < today
      ? { kind: 'late', words: followUpLine(on, today), day: shortDay(on, today) }
      : { kind: 'awaiting', words: 'Awaiting reply' }
  }
  return thread.yourTurn ? { kind: 'yourTurn', words: 'Your turn' } : null
}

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
