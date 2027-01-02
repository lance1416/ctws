import type { Team } from '@ctws/contracts'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../../platform/ui/Button'
import { ForwardIcon, NewIcon } from '../../platform/ui/icons'
import { useMe } from '../auth'
import { SettingsPage } from '../settings/parts'
import { settingsPath } from '../settings/paths'
import { useMembers } from './api'
import { NewTeam } from './NewTeam'
import { TeamMark } from './TeamMark'
import { peopleWords, ROLE } from './words'

/** Every team the account is in; for who can make one, a new one. */
export function Teams() {
  const me = useMe().data
  const [making, setMaking] = useState(false)
  if (!me) return null
  return (
    <SettingsPage
      title="Teams"
      {...(me.teams.length > 0 && { total: me.teams.length })}
      action={
        me.teamsOffered && (
          <Button look="secondary" onClick={() => setMaking(true)}>
            <NewIcon size={16} aria-hidden="true" />
            New team
          </Button>
        )
      }
    >
      {me.teams.length === 0 ? (
        <p className="text-ui text-muted">No teams yet.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-container border border-line bg-panel max-lg:rounded-phone">
          {me.teams.map((team) => (
            <TeamRow key={team.id} team={team} />
          ))}
        </ul>
      )}
      {making && <NewTeam me={me} onClose={() => setMaking(false)} />}
    </SettingsPage>
  )
}

function TeamRow({ team }: { team: Team }) {
  const members = useMembers(team.id)
  return (
    <li data-team>
      <Link
        to={`${settingsPath('teams')}/${team.id}`}
        className="flex min-h-14 items-center gap-3 px-3 py-2 text-ui text-muted hover:bg-hover max-lg:text-meta"
      >
        <TeamMark color={team.color} size={32} />
        <span className="flex min-w-0 flex-1 flex-col lg:contents">
          <span
            title={team.name}
            className="truncate text-ui font-medium text-ink max-lg:text-row lg:flex-1"
          >
            {team.name}
          </span>
          <span className="flex gap-x-3.5 lg:contents">
            <span className="tabular-nums lg:w-24">
              {members.data
                ? peopleWords(members.data.length)
                : members.isError && (
                    <>
                      <span aria-hidden="true">–</span>
                      <span className="sr-only">Couldn’t count the people.</span>
                    </>
                  )}
            </span>
            <span className="lg:w-20">{ROLE[team.role]}</span>
          </span>
        </span>
        <ForwardIcon size={16} aria-hidden="true" className="shrink-0" />
      </Link>
    </li>
  )
}
