import type { Channel, Turn } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { nearDay, shortDay, weekdayDay, weekdayOf } from '../../../platform/time/dates'
import { CHANNEL_ICON, ReplyIcon } from '../../../platform/ui/icons'

/** A follow-up day's chip, in its tone: red when late, amber when near, grey after. */
export const TONE = {
  late: 'bg-stop-bg text-stop-t',
  soon: 'bg-warn-bg text-warn-t',
  later: 'bg-hover text-muted',
} as const

/**
 * How near a follow-up day is: passed is late, red; today or tomorrow is soon, amber;
 * anything after is later, grey.
 */
export function followUpTone(on: string, today: string): 'late' | 'soon' | 'later' {
  if (on < today) return 'late'
  return on <= addDays(today, 1) ? 'soon' : 'later'
}

/** The day on the awaiting table's chip: "Oct 21", "Tomorrow", "Mon, Oct 26". */
export function followUpChip(on: string, today: string): string {
  if (on < today) return shortDay(on, today)
  return nearDay(on, today) ?? weekdayDay(on, today)
}

/** The day as the sidebar says it under a subject: "Follow up was Oct 21", "Follow up tomorrow". */
export function followUpLine(on: string, today: string): string {
  if (on < today) return `Follow up was ${shortDay(on, today)}`
  const near = nearDay(on, today)
  return near ? `Follow up ${near.toLocaleLowerCase()}` : `Follow up ${shortDay(on, today)}`
}

/** What is to be done on a turn's day. */
export type Step = 'follow-up' | 'answer' | 'call-back' | 'get-back'

export const stepOf = (turn: Exclude<Turn, 'nobody'>, channel: Channel): Step =>
  turn === 'them'
    ? 'follow-up'
    : channel === 'call'
      ? 'call-back'
      : channel === 'in_person'
        ? 'get-back'
        : 'answer'

export const STEP_NAME: Record<Step, string> = {
  'follow-up': 'Follow up',
  answer: 'Answer by',
  'call-back': 'Call back',
  'get-back': 'Get back by',
}

/** The same as what a button does: "Answer Mon". */
export const STEP_VERB: Record<Step, string> = {
  ...STEP_NAME,
  answer: 'Answer',
  'get-back': 'Get back',
}

/**
 * What writing the next message is called, wherever it is offered: "Log a call" when I owe a call,
 * else "Reply". `last` is the thread's last message; an earlier one owes nothing and is left out.
 */
export const replyAs = (last?: { turn: Turn | null; channel: Channel }) =>
  last?.turn === 'me' && stepOf(last.turn, last.channel) === 'call-back'
    ? { label: 'Log a call', Icon: CHANNEL_ICON.call }
    : { label: 'Reply', Icon: ReplyIcon }

/** "Answer by Thu", "Call back Jan 5", "Answer was due Dec 27"; a follow-up as `followUpLine`. */
export function stepLine(step: Step, on: string, today: string): string {
  if (step === 'follow-up') return followUpLine(on, today)
  if (on < today) return `${STEP_VERB[step]} was due ${shortDay(on, today)}`
  const near = nearDay(on, today)
  if (near) return `${STEP_VERB[step]} ${near.toLocaleLowerCase()}`
  return `${STEP_NAME[step]} ${on <= addDays(today, 6) ? weekdayOf(on, true) : shortDay(on, today)}`
}

/** The Monday after today: the day "Follow up Mon" moves a follow-up to. */
export function nextMonday(today: string): string {
  let day = addDays(today, 1)
  while (weekdayOf(day, true) !== 'Mon') day = addDays(day, 1)
  return day
}

export type Owed = Exclude<Turn, 'nobody'>
export const owes = (turn: Turn | null): turn is Owed => turn === 'them' || turn === 'me'

/** A turn's switch, and the words before its day. */
export function turnWords(turn: Owed, channel: Channel): { name: string; day: string } {
  if (turn === 'them')
    return {
      name:
        channel === 'call'
          ? 'Waiting for them to call'
          : channel === 'in_person'
            ? 'Waiting to hear from them'
            : 'Waiting for a reply',
      day: 'Follow up on',
    }
  if (channel === 'call') return { name: 'I must call back', day: 'Call back on' }
  if (channel === 'in_person')
    return { name: 'I must get back to them', day: 'Get back to them by' }
  return { name: 'I must answer', day: 'Answer by' }
}
