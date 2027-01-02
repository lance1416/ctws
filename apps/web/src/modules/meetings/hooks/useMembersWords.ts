import type { UserId, Who } from '@ctws/contracts'
import { space } from '../../../platform/http/space'
import { useMe } from '../../../shell/auth'
import { meFirst, personName, useMembers } from '../../../shell/teams'
import type { MeetingMembers } from './useMeetingForm'

/** Who of the team attends, in words; `known` are named without asking who is in the team. */
export function useMembersWords(known: readonly Who[] = []) {
  const me = useMe().data?.id
  const { data: members = [] } = useMembers(space.team)
  const nameOf = (id: UserId) => {
    const one = [...known, ...members].find((m) => m.id === id)
    return one ? personName(one, me) : 'somebody'
  }
  return (who: MeetingMembers): string =>
    who === 'team'
      ? 'Whole team'
      : meFirst(
          who.map((id) => ({ id })),
          me,
        )
          .map(({ id }) => nameOf(id))
          .join(', ') || 'Nobody'
}
