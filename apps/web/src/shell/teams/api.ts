import {
  api,
  type MeResponse,
  type Team,
  TEAM_REFUSALS,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError, call } from '../../platform/http/api'
import { meKey } from '../auth'

/** By team: what is read of one is asked of its workspace, whichever the page is in. */
export const teamKeys = {
  of: (team: WorkspaceId) => ['teams', team] as const,
  members: (team: WorkspaceId) => ['teams', team, 'members'] as const,
  invitations: (team: WorkspaceId) => ['teams', team, 'invitations'] as const,
}

const membersQuery = (team: WorkspaceId) =>
  queryOptions({
    queryKey: teamKeys.members(team),
    queryFn: ({ signal }) => call(api.teams.members, {}, { signal, workspace: team }),
  })

/** The links into the team, open and used; for its owner. */
export const invitationsQuery = (team: WorkspaceId) =>
  queryOptions({
    queryKey: teamKeys.invitations(team),
    queryFn: ({ signal }) => call(api.teams.invitations, {}, { signal, workspace: team }),
  })

export const isNotAMember = (error: unknown): boolean =>
  error instanceof ApiError && error.type === TEAM_REFUSALS.notAMember

/**
 * Who is in a team. Refused to somebody who is out of it by now, the account is read again: it
 * says which teams there are, and the page follows it.
 */
export function useMembers(team: WorkspaceId) {
  const qc = useQueryClient()
  const members = useQuery(membersQuery(team))
  const isOut = isNotAMember(members.error)
  useEffect(() => {
    if (isOut) void qc.invalidateQueries({ queryKey: meKey })
  }, [isOut, qc])
  return members
}

export const createTeam = (
  body: Pick<Team, 'name' | 'color'> & { yourName?: string },
): Promise<Team> => call(api.teams.create, { body })

/** Changes the name or the colour, and shows it wherever the account's teams are. */
export async function updateTeam(
  qc: QueryClient,
  team: WorkspaceId,
  patch: Partial<Pick<Team, 'name' | 'color'>>,
  init: { keepalive?: true } = {},
): Promise<void> {
  const next = await call(api.teams.update, { body: patch }, { ...init, workspace: team })
  qc.setQueryData<MeResponse | null>(
    meKey,
    (me) => me && { ...me, teams: me.teams.map((t) => (t.id === team ? next : t)) },
  )
}

export const removeMember = (team: WorkspaceId, userId: UserId) =>
  call(api.teams.removeMember, { params: { userId } }, { workspace: team })

export const leaveTeam = (team: WorkspaceId) => call(api.teams.leave, {}, { workspace: team })

/** Left, nothing read for the team holds: the private workspace is loaded anew. */
export const openPrivate = () => window.location.replace('/')
