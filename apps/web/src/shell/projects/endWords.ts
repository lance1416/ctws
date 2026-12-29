import { daysBetween } from '@ctws/core/day'
import { shortDay, weekdayDay } from '../../platform/time/dates'

/** How a project's page says the day it should end by, and what is left till then. */
export function endWords(
  endDate: string,
  today: string,
  archived: boolean,
): { says: string; left: string | null; late: boolean } {
  const days = daysBetween(today, endDate)
  if (days === 0) return { says: 'Ends today', left: null, late: false }
  // An archived project is over: its day gone by asks for nothing.
  if (days < 0)
    return { says: `Was to end ${shortDay(endDate, today)}`, left: null, late: !archived }
  return {
    says: `Ends ${weekdayDay(endDate, today)}`,
    left: days === 1 ? '1 day left' : `${days} days left`,
    late: false,
  }
}
