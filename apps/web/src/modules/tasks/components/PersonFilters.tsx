import type { UserId, Who, WorkspaceId } from '@ctws/contracts'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { KIND_ICON, TeamIcon } from '../../../platform/ui/icons'
import { useMe } from '../../../shell/auth'
import { FilterChip, FilterChoices, FilterPop } from '../../../shell/lists'
import { meFirst, NO_PERSON, PersonMark, useMembers } from '../../../shell/teams'
import type { Listed } from '../logic/allTasks'

/** Whose the tasks of a team are: the reader's own, one member's, or nobody's. */
export function PersonFilters({
  team,
  person,
  countOf,
  onPick,
}: {
  team: WorkspaceId
  person: Listed['person']
  countOf: ((id: UserId | null) => number) | undefined
  onPick: (person: string | null) => void
}) {
  const me = useMe().data?.id
  const members = useMembers(team)
  const picked = members.data?.find((m) => m.id === person)
  const choice = (who: Who | null) => ({
    value: who?.id ?? 'none',
    label: who?.name ?? NO_PERSON,
    mark: <PersonMark person={who} />,
    ...(who && who.id === me && { note: 'You' }),
    ...(!who && { apart: true }),
    ...(countOf && { count: countOf(who?.id ?? null) }),
  })
  return (
    <>
      <FilterChip
        icon={KIND_ICON.person}
        count={me && countOf?.(me)}
        on={person === 'me'}
        onToggle={() => onPick(person === 'me' ? null : 'me')}
      >
        Mine
      </FilterChip>
      <FilterPop
        icon={TeamIcon}
        name="Person"
        value={
          person === null || person === 'me'
            ? null
            : person === 'none'
              ? NO_PERSON
              : (picked?.name ?? 'A member')
        }
        onRemove={() => onPick(null)}
      >
        {(close) =>
          isUnread(members) ? (
            <BlockFailed what="members" onRetry={() => void members.refetch()} />
          ) : !members.data ? (
            <SkeletonRows />
          ) : (
            <FilterChoices
              current={person === 'me' ? null : (person as string | null)}
              choices={[...meFirst(members.data, me).map(choice), choice(null)]}
              onPick={(next) => {
                onPick(next)
                close()
              }}
            />
          )
        }
      </FilterPop>
    </>
  )
}
