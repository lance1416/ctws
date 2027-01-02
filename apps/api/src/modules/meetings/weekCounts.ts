import type { WeekCounts } from '../../shell/module'
import { occurrencesBegun } from './queries'

/** The review's "Meetings held": occurrences that began in the week, up to now. */
export const meetingWeekCounts: WeekCounts = async (q, workspaceId, window) => ({
  // A count says nothing of who takes part.
  meetingsHeld: await occurrencesBegun(q, { workspaceId, isTeam: false }, window),
})
