import type { TeamMember, UserId } from '@ctws/contracts'
import { cityOf } from '@ctws/core/clock'

/** The heading over the members `@` offers, before the kinds of things. */
export const MEMBERS = 'Members'

/** How long the things wait for the members, whose rows come before theirs. */
export const MEMBERS_WAIT_MS = 1000

/** A member `@` offers; `detail` says which one where the name alone does not. */
export type OfferedMember = {
  type: 'member'
  id: UserId
  title: string
  avatarId: TeamMember['avatarId']
  detail?: string
}

/**
 * The members whose name has `words` in it: first where the name starts with them, then where one
 * of its words does. Two of one name are told apart by their cities.
 */
export function membersNamed(
  words: string,
  members: readonly TeamMember[],
  me: UserId | undefined,
): OfferedMember[] {
  const sought = words.toLocaleLowerCase()
  const at = (name: string) => {
    const lower = name.toLocaleLowerCase()
    if (lower.startsWith(sought)) return 0
    if (lower.split(/[\s\-([]+/).some((word) => word.startsWith(sought))) return 1
    return lower.includes(sought) ? 2 : null
  }
  const detail = (m: TeamMember) => {
    if (m.id === me) return 'You'
    return members.some((o) => o.id !== m.id && o.name === m.name) ? cityOf(m.timezone) : null
  }
  return members
    .flatMap((member) => {
      const rank = at(member.name)
      return rank === null ? [] : [{ member, rank }]
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ member }) => {
      const said = detail(member)
      return {
        type: 'member',
        id: member.id,
        title: member.name,
        avatarId: member.avatarId,
        ...(said !== null && { detail: said }),
      }
    })
}
