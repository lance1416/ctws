import { daysBetween } from '@ctws/core/day'
import { shortDay, weekdayDay } from '../../platform/time/dates'
import { type DueTone, dueTone } from '../../platform/time/dueTone'

/** How a project's page says the day it should end by, and what is left till then. */
export function endWords(
  endDate: string,
  today: string,
  archived: boolean,
): { says: string; left: string | null; tone: DueTone } {
  // An archived project is over: its day gone by asks for nothing.
  const tone = dueTone(endDate, today, archived)
  const days = daysBetween(today, endDate)
  if (days === 0) return { says: 'Ends today', left: null, tone }
  if (days < 0) return { says: `Was to end ${shortDay(endDate, today)}`, left: null, tone }
  return {
    says: `Ends ${weekdayDay(endDate, today)}`,
    left: days === 1 ? '1 day left' : `${days} days left`,
    tone,
  }
}
