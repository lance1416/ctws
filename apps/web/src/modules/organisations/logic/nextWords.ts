import type { LastContact } from '@ctws/contracts'
import { shortDay } from '../../../platform/time/dates'

/** What comes next, in words and in its tone. */
export type NextStep = {
  text: string
  /** The day of a meeting, after its name. */
  on?: string
  tone: 'late' | 'soon' | 'later'
}

/** What comes next with an organisation, as the "Next" column says it, and in which tone; null is nothing. */
export function nextWords(next: LastContact['next'], today: string): NextStep | null {
  switch (next.kind) {
    case 'meeting':
      return { text: next.title, on: shortDay(next.on, today), tone: 'later' }
    case 'your-turn':
      return { text: 'Your turn', tone: 'soon' }
    case 'follow-up':
      return next.late
        ? { text: 'Follow up late', tone: 'late' }
        : { text: `Follow up ${shortDay(next.on, today)}`, tone: 'later' }
    case 'no-reply':
      return { text: `No reply, ${next.days} days`, tone: 'soon' }
    case 'nothing':
      return null
  }
}
