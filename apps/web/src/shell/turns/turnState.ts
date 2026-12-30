import type { Channel, Turn } from '@ctws/contracts'
import { shortDay } from '../../platform/time/dates'
import { stepLine, stepOf } from './followUp'

/** What is known of a thread wherever it is listed: how its last message leaves it. */
export type Standing = {
  /** The last message's. */
  channel: Channel
  awaiting: { turn: Exclude<Turn, 'nobody'>; followUpOn: string | null } | null
  yourTurn: boolean
}

export type TurnState = {
  kind: 'late' | 'awaiting' | 'yourTurn' | 'callBack'
  words: string
  /** The day its words end with. */
  day?: string
}

/** How a thread stands, in the words every page says it in; null when there is nothing to say. */
export function turnState(thread: Standing, today: string): TurnState | null {
  const { awaiting } = thread
  const on = awaiting?.followUpOn ?? null
  if (awaiting && on !== null) {
    const step = stepOf(awaiting.turn, thread.channel)
    const words = stepLine(step, on, today)
    if (on < today) return { kind: 'late', words, day: shortDay(on, today) }
    if (step !== 'follow-up') return { kind: step === 'call-back' ? 'callBack' : 'yourTurn', words }
  }
  if (awaiting?.turn === 'them') return { kind: 'awaiting', words: 'Awaiting reply' }
  return thread.yourTurn ? { kind: 'yourTurn', words: 'Your turn' } : null
}
