import type { LastContact } from '@ctws/contracts'
import { shortDay } from '../../../platform/time/dates'
import { type DueTone, dueTone } from '../../../platform/time/dueTone'
import { turnState } from '../../../shell/turns'

/** What comes next, in words and in its tone. */
export type NextStep = {
  text: string
  /** The day of a meeting, after its name. */
  on?: string
  tone: DueTone
  /** Mine to do: said on a phone too, however far off its day is. */
  mine?: true
}

const mine = (next: Extract<LastContact['next'], { kind: 'your-turn' }>) => ({
  channel: next.channel,
  awaiting: { turn: 'me' as const, followUpOn: next.on },
  yourTurn: true,
})

/** What comes next with an organisation, as the "Next" column says it, and in which tone; null is nothing. */
export function nextWords(next: LastContact['next'], today: string): NextStep | null {
  switch (next.kind) {
    case 'meeting':
      return { text: next.title, on: shortDay(next.on, today), tone: 'quiet' }
    case 'your-turn':
      return {
        text: turnState(mine(next), today)!.words,
        tone: next.on === null ? 'soon' : dueTone(next.on, today),
        mine: true,
      }
    case 'follow-up':
      return next.late
        ? { text: 'Follow up late', tone: 'late' }
        : { text: `Follow up ${shortDay(next.on, today)}`, tone: dueTone(next.on, today) }
    case 'no-reply':
      return { text: `No reply, ${next.days} days`, tone: 'soon' }
    case 'nothing':
      return null
  }
}
