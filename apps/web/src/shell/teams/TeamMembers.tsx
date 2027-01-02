import type { MeResponse, Team, TeamMember } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { refusalText } from '../../platform/http/retry'
import { useNow } from '../../platform/time/useNow'
import { type Action, ActionMenu } from '../../platform/ui/ActionMenu'
import { Avatar } from '../../platform/ui/Avatar'
import { Block, BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { focusAfterSaved } from '../../platform/ui/focusAfter'
import { RemoveMemberIcon, ResetLinkIcon, TeamIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { useAccountToday, useDayOf } from '../auth'
import { invitationsQuery, makeResetLink, removeMember, teamKeys, useMembers } from './api'
import { LinkOnce } from './LinkOnce'
import { removeQuestion, ROLE, timeThere, untilWords } from './words'

/**
 * Everybody in the team. Its owner can take one of the others out, and who runs the server can make
 * them a link to a new password.
 */
export function TeamMembers({ team, me }: { team: Team; me: MeResponse }) {
  const members = useMembers(team.id)
  const qc = useQueryClient()
  const now = useNow()
  const say = useUndo()
  const [asking, setAsking] = useState<TeamMember | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const isOwner = team.role === 'owner'
  const isAdmin = me.role === 'admin'
  const today = useAccountToday()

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

  const reset = useMutation({
    mutationFn: (member: TeamMember) => makeResetLink(member.id),
    // The window alone holds the link: closed, nothing does.
    gcTime: 0,
    meta: { refresh: false, ownsError: true },
    onError: (e, member) =>
      say.failed(() => reset.mutate(member), refusalText(e), 'Couldn’t make a link.'),
  })

  const actionsOn = (member: TeamMember): Action[][] => [
    isAdmin
      ? [
          {
            label: 'Make a password reset link…',
            icon: ResetLinkIcon,
            run: () => {
              if (!reset.isPending) reset.mutate(member)
            },
          },
        ]
      : [],
    isOwner
      ? [
          {
            label: 'Remove…',
            icon: RemoveMemberIcon,
            danger: true,
            run: () => setAsking(member),
          },
        ]
      : [],
  ]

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
              isMe={member.id === me.id}
              now={now}
              // One's own row keeps the room, so the columns stay in line.
              actions={isOwner || isAdmin ? actionsOn(member) : null}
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
      {reset.data && reset.variables && (
        <LinkOnce
          title={`Reset link for ${reset.variables.name}`}
          says={`Send it to them. It works once, until ${untilWords(reset.data.expiresAt, me.timezone, today)}.`}
          address={`/reset/${reset.data.token}`}
          onClose={reset.reset}
        />
      )}
    </Block>
  )
}

function MemberRow({
  member,
  isMe,
  now,
  actions,
}: {
  member: TeamMember
  isMe: boolean
  now: Date
  actions: Action[][] | null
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
        actions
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
      {actions && !isMe && (
        <ActionMenu
          label={`More for ${member.name}`}
          about={{ mark: avatar, title: member.name }}
          groups={actions}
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
