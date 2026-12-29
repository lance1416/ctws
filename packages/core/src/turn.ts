import {
  ANSWER_DAYS,
  CALL_BACK_DAYS,
  type Channel,
  FOLLOW_UP_DAYS,
  spoken,
  type Turn,
} from '@ctws/contracts'
import { dayIn } from './clock'
import { addDays } from './day'

/** The day a turn falls on when none is given, by the day of the message on the account's calendar. */
export function turnDay(
  turn: Exclude<Turn, 'nobody'>,
  channel: Channel,
  occurredAt: Date,
  zone: string,
): string {
  const after = turn === 'them' ? FOLLOW_UP_DAYS : spoken(channel) ? CALL_BACK_DAYS : ANSWER_DAYS
  return addDays(dayIn(occurredAt, zone), after)
}
