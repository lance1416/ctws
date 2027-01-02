/** What modules may use of the members of a team: who a row names, and who may be named. */
export { changedBy, lastChangedBy, signed, signersOf } from './changed'
export { NotInThisTeamError } from './errors'
export { isPersonLeftSql } from './left'
export { assertStill, inTheLog, isOfField, nameOfOther, replacedBy } from './since'
export { stillIn, teamIds } from './team'
export { teamMember, whoAre } from './who'
