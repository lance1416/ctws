import type { HubPart } from '../../shell/hub'
import { membersIn, takesPart } from './members'
import { entriesOf, occurrencesBegun, wholeTeamOf } from './queries'

/** The meetings of a person's own day: of a team, those they take part in. */
export const meetingHub: HubPart<'meetings' | 'held' | 'attended'> = {
  meetings: (q, at, range) => entriesOf(q, at, at.by, range),
  held: (q, at, window) => occurrencesBegun(q, at, window, at.by),
  attended: async (q, at, ids) => {
    const found = await wholeTeamOf(q, at.workspaceId, ids)
    const members = await membersIn(q, at.workspaceId, ids)
    const mine = takesPart(at.by)
    return new Set(found.filter((m) => mine({ members: members(m) })).map((m) => m.id))
  },
}
