import type { MeResponse, Team } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { leaveTeamPage } from '../../platform/http/outOfTeam'
import { refusalText } from '../../platform/http/retry'
import { Button } from '../../platform/ui/Button'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { BackIcon } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'
import { useUndo } from '../../platform/ui/undo'
import { useMe } from '../auth'
import { PhoneBackTo } from '../layout/PhoneBackTo'
import { SettingsPage } from '../settings/parts'
import { settingsPath } from '../settings/paths'
import { isNotAMember, leaveTeam } from './api'
import { DeleteTeam } from './DeleteTeam'
import { InvitationLinks } from './InvitationLinks'
import { TeamDetails } from './TeamDetails'
import { TeamMark } from './TeamMark'
import { TeamMembers } from './TeamMembers'
import { leaveQuestion } from './words'

/**
 * One team: who is in it, and for its owner its name and colour, the links into it and its end. An
 * address of a team the account is not in, or not any more, goes to the list.
 */
export function TeamPage({ id }: { id: string }) {
  const me = useMe().data
  const team = me?.teams.find((t) => t.id === id)
  if (!me || !team) return <Navigate to={settingsPath('teams')} replace />
  return <OfTeam me={me} team={team} />
}

function OfTeam({ me, team }: { me: MeResponse; team: Team }) {
  const isOwner = team.role === 'owner'
  return (
    <SettingsPage
      title={team.name}
      back={<BackToTeams />}
      mark={<TeamMark color={team.color} size={40} />}
      action={!isOwner && <LeaveTeam team={team} />}
    >
      {isOwner && <TeamDetails team={team} />}
      <TeamMembers team={team} me={me} />
      {isOwner && (
        <>
          <InvitationLinks team={team} />
          <DeleteTeam team={team} />
        </>
      )}
    </SettingsPage>
  )
}

/** On a desk too: the sidebar is at Teams already, and does not say that there is a list over this. */
function BackToTeams() {
  const phone = usePhone()
  const to = settingsPath('teams')
  if (phone) return <PhoneBackTo to={to} label="Teams" />
  return (
    <Link to={to} className="mb-1.5 -ml-0.5 flex items-center gap-1 self-start text-ui text-task-t">
      <BackIcon size={14} aria-hidden="true" />
      Teams
    </Link>
  )
}

function LeaveTeam({ team }: { team: Team }) {
  const say = useUndo()
  const [asking, setAsking] = useState(false)
  const leave = useMutation({
    mutationFn: () => leaveTeam(team.id),
    // The page is loaded anew.
    meta: { refresh: false, ownsError: true },
    onSuccess: () => leaveTeamPage(team),
    onError: (e) => {
      // Out already: what was asked for.
      if (isNotAMember(e)) return leaveTeamPage(team)
      setAsking(false)
      say.failed(() => leave.mutate(), refusalText(e), `Couldn’t leave ${team.name}.`)
    },
  })
  return (
    <>
      <Button look="secondary" onClick={() => setAsking(true)}>
        Leave…
      </Button>
      {asking && (
        <DeleteConfirm
          label={`Leave ${team.name}`}
          message={leaveQuestion(team.name)}
          confirm="Leave"
          busy={leave.isPending || leave.isSuccess}
          onConfirm={() => leave.mutate()}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  )
}
