import type { Team, TeamMember, UserId } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { refusalText } from '../../platform/http/retry'
import { useNow } from '../../platform/time/useNow'
import { ActionMenu } from '../../platform/ui/ActionMenu'
import { Avatar } from '../../platform/ui/Avatar'
import { Block, BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { focusAfterSaved } from '../../platform/ui/focusAfter'
import { RemoveMemberIcon, TeamIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { useDayOf } from '../auth'
import { invitationsQuery, removeMember, teamKeys, useMembers } from './api'
import { removeQuestion, ROLE, timeThere } from './words'

/** Everybody in the team; its owner can take one of the others out. */
export function TeamMembers({ team, me }: { team: Team; me: UserId }) {
  const members = useMembers(team.id)
  const qc = useQueryClient()
  const now = useNow()
  const say = useUndo()
  const [asking, setAsking] = useState<TeamMember | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const isOwner = team.role === 'owner'

  const remove = useMutation({
    mutationFn: ({ member }: { member: TeamMember; then: () => void }) =>
      removeMember(qc, team.id, member.id),
    meta: { changes: [], awaits: [teamKeys.of(team.id)], ownsError: true },
    onSuccess: (_, { then }) => {
      setAsking(null)
      // After the closed question has given the focus back.
      setTimeout(then)
    },
    onError: (e, how) => {
      setAsking(null)
      say.failed(() => remove.mutate(how), refusalText(e), `Couldn’t remove ${how.member.name}.`)
    },
  })

  return (
    <Block
      badge={{ icon: TeamIcon, tint: 'text-muted' }}
      title="Members"
      count={members.data?.length}
      className="max-lg:rounded-phone"
    >
      {members.data ? (
        <ul ref={list} className="divide-y divide-line">
          {members.data.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              isMe={member.id === me}
              now={now}
              // The owner's own row keeps the room, so the columns stay in line.
              hasMenu={isOwner}
              onRemove={() => setAsking(member)}
            />
          ))}
        </ul>
      ) : members.isError ? (
        <BlockFailed what="members" onRetry={() => void members.refetch()} />
      ) : (
        <SkeletonRows />
      )}
      {asking && (
        <AskRemove
          team={team}
          member={asking}
          busy={remove.isPending}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            const row = list.current?.querySelector<HTMLElement>(`[data-member="${asking.id}"]`)
            remove.mutate({ member: asking, then: focusAfterSaved(row ?? null, 'button') })
          }}
        />
      )}
    </Block>
  )
}

function MemberRow({
  member,
  isMe,
  now,
  hasMenu,
  onRemove,
}: {
  member: TeamMember
  isMe: boolean
  now: Date
  hasMenu: boolean
  onRemove: () => void
}) {
  const dayOf = useDayOf()
  const there = timeThere(now, member.timezone)
  const avatar = (
    <Avatar initials={avatarInitials(splitName(member.name))} photo={member.avatarId} size={32} />
  )
  return (
    <li
      data-member={member.id}
      className={`grid min-h-12 items-center gap-x-3 px-3 text-ui text-muted max-lg:grid-cols-[2rem_minmax(0,1fr)_auto] max-lg:py-2 max-lg:text-meta ${
        hasMenu
          ? 'lg:grid-cols-[2rem_minmax(0,1fr)_4.5rem_8.5rem_8.5rem_1.75rem]'
          : 'lg:grid-cols-[2rem_minmax(0,1fr)_4.5rem_8.5rem_8.5rem]'
      }`}
    >
      {avatar}
      <div className="min-w-0 lg:contents">
        <p title={member.name} className="truncate text-ui max-lg:text-row">
          <span className="font-medium text-ink">{member.name}</span>
          {isMe && ' You'}
        </p>
        <div className="flex gap-x-3.5 lg:contents">
          <span>{ROLE[member.role]}</span>
          <span title={there} className="min-w-0 truncate tabular-nums">
            {there}
          </span>
        </div>
        <span className="tabular-nums">Joined {dayOf(member.joinedAt)}</span>
      </div>
      {hasMenu && !isMe && (
        <ActionMenu
          label={`More for ${member.name}`}
          about={{ mark: avatar, title: member.name }}
          groups={[[{ label: 'Remove…', icon: RemoveMemberIcon, danger: true, run: onRemove }]]}
        />
      )}
    </li>
  )
}

/** The question, once it is known whether the team has open links, which the removal ends. */
function AskRemove({
  team,
  member,
  busy,
  onConfirm,
  onCancel,
}: {
  team: Team
  member: TeamMember
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const links = useQuery(invitationsQuery(team.id))
  // Not known, it is said all the same.
  const hasOpenLinks = links.data?.some((l) => l.usedBy === null) ?? links.isError
  return (
    <DeleteConfirm
      label={`Remove ${member.name}`}
      message={removeQuestion(member.name, team.name, hasOpenLinks)}
      confirm="Remove"
      // Asked again, what was read before may be over.
      busy={busy || links.isFetching}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
