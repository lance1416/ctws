import {
  api,
  type DeletedResponse,
  type InvitationId,
  type MeResponse,
  type Team,
  TEAM_REFUSALS,
  type UserId,
  type Who,
  type WorkspaceId,
} from '@ctws/contracts'
import {
  type QueryClient,
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError, call } from '../../platform/http/api'
import { meKey } from '../auth'

/** By team: what is read of one is asked of its workspace, whichever the page is in. */
export const teamKeys = {
  of: (team: WorkspaceId | null) => ['teams', team] as const,
  members: (team: WorkspaceId | null) => ['teams', team, 'members'] as const,
  invitations: (team: WorkspaceId) => ['teams', team, 'invitations'] as const,
}

const membersQuery = (team: WorkspaceId | null) =>
  queryOptions({
    queryKey: teamKeys.members(team),
    queryFn: team
      ? ({ signal }) => call(api.teams.members, {}, { signal, workspace: team })
      : skipToken,
  })

/** The reader before the others, who stay in their order. */
export const meFirst = <T extends { id: UserId }>(
  members: readonly T[],
  me: UserId | undefined,
): readonly T[] => [...members.filter((m) => m.id === me), ...members.filter((m) => m.id !== me)]

/** The links into the team, open and used; for its owner. */
export const invitationsQuery = (team: WorkspaceId) =>
  queryOptions({
    queryKey: teamKeys.invitations(team),
    queryFn: ({ signal }) => call(api.teams.invitations, {}, { signal, workspace: team }),
  })

export const isNotAMember = (error: unknown): boolean =>
  error instanceof ApiError && error.type === TEAM_REFUSALS.notAMember

/**
 * Who is in a team; asked of nobody where there is none. Refused to somebody who is out of it by
 * now, the account is read again: it says which teams there are, and the page follows it.
 */
export function useMembers(team: WorkspaceId | null) {
  const qc = useQueryClient()
  const members = useQuery(membersQuery(team))
  const isOut = isNotAMember(members.error)
  useEffect(() => {
    if (isOut) void qc.invalidateQueries({ queryKey: meKey })
  }, [isOut, qc])
  return members
}

/** Asks who is in a team, which is refused to somebody who is not in it any more. */
export function useAskMembers(): (team: WorkspaceId) => Promise<unknown> {
  const qc = useQueryClient()
  return async (team) => {
    try {
      await qc.fetchQuery({ ...membersQuery(team), staleTime: 0 })
    } catch (error) {
      if (isNotAMember(error)) void qc.invalidateQueries({ queryKey: meKey })
      throw error
    }
  }
}

/** The person picked for a new thing; nobody, once they have left the team. */
export function useStillIn(team: WorkspaceId | null, picked: Who | null): Who | null {
  const members = useMembers(picked ? team : null).data
  return picked && members && !members.some((m) => m.id === picked.id) ? null : picked
}

/** Shows what became of the account's teams wherever they are read, without asking for them again. */
const setTeams = (qc: QueryClient, next: (teams: Team[]) => Team[]) =>
  qc.setQueryData<MeResponse | null>(meKey, (me) => me && { ...me, teams: next(me.teams) })

/**
 * Makes a team, and has it among the account's own at once: its page opens whatever is read next.
 * It may be there, where the answer to an earlier press was lost.
 */
export async function createTeam(
  qc: QueryClient,
  body: Pick<Team, 'id' | 'name' | 'color'> & { yourName?: string },
): Promise<Team> {
  const made = await call(api.teams.create, { body })
  setTeams(qc, (teams) => [...teams.filter((t) => t.id !== made.id), made])
  return made
}

/** Changes the name or the colour, and shows it wherever the account's teams are. */
export async function updateTeam(
  qc: QueryClient,
  team: WorkspaceId,
  patch: Partial<Pick<Team, 'name' | 'color'>>,
  init: { keepalive?: true } = {},
): Promise<Team> {
  const next = await call(api.teams.update, { body: patch }, { ...init, workspace: team })
  setTeams(qc, (teams) => teams.map((t) => (t.id === team ? next : t)))
  return next
}

/** Takes somebody out, and out of the list at once. */
export async function removeMember(
  qc: QueryClient,
  team: WorkspaceId,
  userId: UserId,
): Promise<void> {
  await call(api.teams.removeMember, { params: { userId } }, { workspace: team })
  qc.setQueryData(membersQuery(team).queryKey, (all) => all?.filter((m) => m.id !== userId))
}

/** Makes a link into the team. Its token is in this answer only. */
export const invite = (team: WorkspaceId) => call(api.teams.invite, {}, { workspace: team })

export const withdrawInvitation = (team: WorkspaceId, id: InvitationId) =>
  call(api.teams.withdraw, { params: { id } }, { workspace: team })

/** Makes a link to a new password, for the admin. Its token is in this answer only. */
export const makeResetLink = (id: UserId) => call(api.admin.resetLink, { params: { id } })

export const deleteTeam = (team: WorkspaceId, name: string): Promise<DeletedResponse> =>
  call(api.teams.remove, { body: { name } }, { workspace: team })

/** Takes a team out of the account's own: its page goes to the list then. */
export const dropTeam = (qc: QueryClient, team: WorkspaceId) =>
  setTeams(qc, (teams) => teams.filter((t) => t.id !== team))

export const leaveTeam = (team: WorkspaceId) => call(api.teams.leave, {}, { workspace: team })
