import type { ProjectColor, TeamRole, WorkspaceId } from '@ctws/contracts'
import { goUnasked } from '../../platform/http/leaving'
import { teamOfPage } from '../../platform/http/outOfTeam'
import { addressIn, space } from '../../platform/http/space'
import { useMe } from '../auth/useMe'
import { useLeaveBy } from '../layout/signOut'

/** The workspace of this page, with its name, colour and my role; null while `me` is on its way. */
export function useSpace(): {
  id: WorkspaceId
  team: { name: string; color: ProjectColor } | null
  role: TeamRole
} | null {
  const me = useMe().data
  if (!me) return null
  if (!space.team) return { id: me.workspaceId, team: null, role: 'owner' }
  // Just after a sign-in the teams are not read yet; out of the team, the page still says whose it is.
  const teams = me.teams as typeof me.teams | undefined
  const team = teams?.find((t) => t.id === space.team) ?? teamOfPage()
  return team && { id: team.id, team: { name: team.name, color: team.color }, role: team.role }
}

/**
 * Finishes what is being saved, as signing out does, then loads the workspace, at its Workbench or
 * at `path`. `leaving` runs as the page goes, which the person may call off before.
 */
export function useGoToSpace(): (
  team: WorkspaceId | null,
  path?: string,
  leaving?: () => void,
) => Promise<void> {
  const leaveBy = useLeaveBy()
  return (team, path = '/', leaving) => {
    const go = () => {
      leaving?.()
      window.location.assign(addressIn(team, path))
    }
    return leaveBy({
      go,
      unsaved: {
        label: 'Go to another workspace',
        message: 'Something you wrote isn’t saved. Going now discards what isn’t saved.',
        confirm: 'Go anyway',
        go: () => goUnasked(go),
      },
      withValues: true,
    })
  }
}
