import { z } from 'zod'

/** A private workspace is one account's own; a team is shared by its members. */
export const WORKSPACE_KINDS = ['private', 'team'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]

/** What a member is in a team, which is not the account's role in the instance. */
export const TEAM_ROLES = ['owner', 'member'] as const
export type TeamRole = (typeof TEAM_ROLES)[number]

export const teamName = z.string().trim().min(1).max(60)

/** The header that says which workspace a request is for, when it is not the person's own. */
export const WORKSPACE_HEADER = 'x-ctws-workspace'

/** Why a request for a team is refused: the `type` of the refusal. */
export const TEAM_REFUSALS = {
  /** The person is not in that workspace, or there is none. */
  notAMember: 'urn:ctws:problem:not-a-member',
  /** The endpoint does not answer for a team. */
  privateOnly: 'urn:ctws:problem:private-only',
} as const
