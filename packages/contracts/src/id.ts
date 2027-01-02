import { z } from 'zod'

/**
 * Ids are uuids, read in lower case: one in upper case names the same thing, so it is folded at
 * the boundary rather than compared case-blind everywhere. Each kind of thing has its own brand,
 * so a project's id passed where a task's is expected does not compile.
 */
const idOf = <Brand extends string>() => z.uuid().toLowerCase().brand<Brand, 'inout'>()

export const taskId = idOf<'TaskId'>()
export type TaskId = z.infer<typeof taskId>

export const projectId = idOf<'ProjectId'>()
export type ProjectId = z.infer<typeof projectId>

export const personId = idOf<'PersonId'>()
export type PersonId = z.infer<typeof personId>

/** A stored file: a photo now, a link's preview image later. */
export const fileId = idOf<'FileId'>()
export type FileId = z.infer<typeof fileId>

/** One photo set aside by a delete, while it can still be put back. */
export const undoToken = idOf<'UndoToken'>()
export type UndoToken = z.infer<typeof undoToken>

export const meetingId = idOf<'MeetingId'>()
export type MeetingId = z.infer<typeof meetingId>

export const readingId = idOf<'ReadingId'>()
export type ReadingId = z.infer<typeof readingId>

export const relationId = idOf<'RelationId'>()
export type RelationId = z.infer<typeof relationId>

export const resourceId = idOf<'ResourceId'>()
export type ResourceId = z.infer<typeof resourceId>

export const organisationId = idOf<'OrganisationId'>()
export type OrganisationId = z.infer<typeof organisationId>

export const roleId = idOf<'RoleId'>()
export type RoleId = z.infer<typeof roleId>

export const circleId = idOf<'CircleId'>()
export type CircleId = z.infer<typeof circleId>

export const stageId = idOf<'StageId'>()
export type StageId = z.infer<typeof stageId>

export const communicationId = idOf<'CommunicationId'>()
export type CommunicationId = z.infer<typeof communicationId>

export const communicationThreadId = idOf<'CommunicationThreadId'>()
export type CommunicationThreadId = z.infer<typeof communicationThreadId>

export const noteId = idOf<'NoteId'>()
export type NoteId = z.infer<typeof noteId>

export const noteFolderId = idOf<'NoteFolderId'>()
export type NoteFolderId = z.infer<typeof noteFolderId>

/** One delete, which may have taken many things: what brings them back. */
export const deletionId = idOf<'DeletionId'>()
export type DeletionId = z.infer<typeof deletionId>

export const workspaceId = idOf<'WorkspaceId'>()
export type WorkspaceId = z.infer<typeof workspaceId>

export const invitationId = idOf<'InvitationId'>()
export type InvitationId = z.infer<typeof invitationId>

/** One line of what the admin sees of sign-ins and invitations. */
export const traceId = idOf<'TraceId'>()
export type TraceId = z.infer<typeof traceId>

export const userId = idOf<'UserId'>()
export type UserId = z.infer<typeof userId>

/**
 * A string from outside any schema (a path segment, a stored recent) read as an id of `schema`'s
 * kind. Not checked: a malformed one is the server's to refuse, as it would be unbranded.
 */
export const idFrom = <Schema extends z.ZodType<string>>(_schema: Schema, value: string) =>
  value.toLowerCase() as z.infer<Schema>

/** The id of a thing at either end of a link; the `type` beside it says which kind. */
export const objectId = z.uuid().toLowerCase()
