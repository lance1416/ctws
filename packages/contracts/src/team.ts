import { z } from 'zod'
import { instant, linkBody, nameText, patchOf } from './common'
import { fileId, invitationId, userId, workspaceId } from './id'
import { projectColor } from './project'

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
  /** The endpoint answers for a team only. */
  teamOnly: 'urn:ctws:problem:team-only',
  /** Only the owner of the workspace may do this. */
  ownerOnly: 'urn:ctws:problem:owner-only',
  /** A team always has its owner, who can neither leave nor be removed. */
  ownerStays: 'urn:ctws:problem:owner-stays',
  /** The other members would have no name to show for this person. */
  yourNameFirst: 'urn:ctws:problem:your-name-first',
  /** A team is deleted by its name, and this is not it. */
  otherName: 'urn:ctws:problem:other-name',
  /** The server has teams turned off, so none can be made. */
  teamsOff: 'urn:ctws:problem:teams-off',
} as const

/** A team, and what the person who asks is in it. */
export const teamResponse = z.object({
  id: workspaceId,
  name: z.string(),
  color: projectColor,
  role: z.enum(TEAM_ROLES),
})
export type Team = z.infer<typeof teamResponse>

export const createTeamBody = z
  .object({
    /** The id it will have: sent again, its answer lost, the create makes no second one. */
    id: workspaceId.optional(),
    name: teamName,
    color: projectColor,
    /** For an account that has no name yet; one that has keeps its own. */
    yourName: nameText.optional(),
  })
  .strict()

/** The name of the team, as the person typed it: whoever deletes a team has read which one. */
export const removeTeamBody = z.object({ name: teamName }).strict()

export const updateTeamBody = patchOf({ name: teamName, color: projectColor })

/** An account as the other members of its teams see it. */
export const whoResponse = z.object({ id: userId, name: z.string(), avatarId: fileId.nullable() })
export type Who = z.infer<typeof whoResponse>

/**
 * Who made a thing of a team, and who changed it last, by the name of now, also of a person who has
 * left. Both null in a private workspace and where it is not known; `changedBy` also while nobody
 * has changed it since it was made.
 */
export const signedBy = { madeBy: whoResponse.nullable(), changedBy: whoResponse.nullable() }

const teamMember = whoResponse.extend({
  role: z.enum(TEAM_ROLES),
  timezone: z.string(),
  joinedAt: instant,
})
export type TeamMember = z.infer<typeof teamMember>

/** The owner first, then in the order in which they joined. */
export const teamMembersResponse = z.array(teamMember)

export const teamMemberParams = z.object({ userId }).strict()

/** How many open invitations of the team ended with the removal. */
export const memberRemovedResponse = z.object({ withdrawn: z.number().int().nonnegative() })

/** The token is in this answer only: the server keeps a hash of it. */
export const inviteResponse = z.object({ id: invitationId, token: z.string(), expiresAt: instant })

const invitation = z.object({
  id: invitationId,
  madeAt: instant,
  expiresAt: instant,
  /** The name of who came in by it; null while it is open. */
  usedBy: z.string().nullable(),
})
export type Invitation = z.infer<typeof invitation>

/** Those that are open and those that were used, the newest first. */
export const invitationsResponse = z.array(invitation)

export const invitationParams = z.object({ id: invitationId }).strict()

/** What a person sees before they join. */
export const invitationLookResponse = z.object({
  team: z.string(),
  color: projectColor,
  invitedBy: z.string(),
  expiresAt: instant,
})
export type InvitationLook = z.infer<typeof invitationLookResponse>

/** `yourName` as where a team is made. */
export const joinBody = linkBody.extend({ yourName: nameText.optional() })

export const joinResponse = z.object({ workspaceId })
