import { space } from '../../platform/http/space'

/** What `@` names in a team: its members and its things, and no people of one's own. */
const OF_A_TEAM = 'a member, a task or a meeting'

/** What empty notes say. */
export const writeHint = () => `Write, or type @ to mention ${space.team ? OF_A_TEAM : 'someone'}`

/** What the empty page of a note says. */
export const startHint = () =>
  `Start writing. # makes a heading, - [ ] a check box, @ names ${space.team ? OF_A_TEAM : 'a person'}.`
