import { z } from 'zod'

/** A private workspace is one account's own; a team is shared by its members. */
export const WORKSPACE_KINDS = ['private', 'team'] as const
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number]

/** What a member is in a team, which is not the account's role in the instance. */
export const TEAM_ROLES = ['owner', 'member'] as const
export type TeamRole = (typeof TEAM_ROLES)[number]

export const teamName = z.string().trim().min(1).max(60)
