import { RESTORE_DAYS, type TeamRole } from '@ctws/contracts'
import { cityOf, clockTime } from '@ctws/core/clock'
import { nearDay, shortDay, unbroken, ymd } from '../../platform/time/dates'

export const ROLE: Record<TeamRole, string> = { owner: 'Owner', member: 'Member' }

export const peopleWords = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`

/** "09:20 in Toronto"; the city alone where this browser does not know the zone. */
export function timeThere(now: Date, zone: string): string {
  const city = cityOf(zone)
  try {
    return `${clockTime(now, zone)} in ${city}`
  } catch {
    return city
  }
}

/** In a sentence: "until tomorrow at 14:20", "until Jan 19 at 14:20". */
export function untilWords(at: string, zone: string, today: string): string {
  const day = ymd(new Date(at), zone)
  const words = nearDay(day, today)?.toLowerCase() ?? unbroken(shortDay(day, today))
  return `${words} at ${clockTime(new Date(at), zone)}`
}

/** `people` is how many are in the team; not known, it is said without the number. */
export function deleteQuestion(team: string, people: number | undefined): string {
  const all =
    people === undefined ? 'everyone in it' : people === 2 ? 'both people' : `all ${people} people`
  const whose = people === 1 ? '' : `, for ${all}`
  return (
    `Delete ${team}? All its projects, tasks, notes and meetings go${whose}. ` +
    `You can restore it for ${RESTORE_DAYS} days.`
  )
}

/** Removing somebody ends every open link into the team, which they may have. */
export const removeQuestion = (name: string, team: string, hasOpenLinks: boolean) =>
  `Remove ${name} from ${team}? They cannot open it from now on. ` +
  `What they wrote stays, with their name.${hasOpenLinks ? ' Open invitation links stop working.' : ''}`

export const leaveQuestion = (team: string) =>
  `Leave ${team}? You cannot open it from now on. What you wrote stays, with your name.`
