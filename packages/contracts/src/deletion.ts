import { z } from 'zod'
import { CHANNELS } from './channel'
import { instant } from './common'
import { deletionId, objectId, userId } from './id'
import { localTime } from './meeting'
import { OBJECT_TYPES } from './object'
import { projectColors } from './project'
import { LIST_PAGE, listSearch, listTotals, pageInfo, pageQuery } from './page'
import { whoResponse } from './team'

/**
 * What was deleted lately and can still be brought back. One delete is one entry, whatever went
 * with it: a project and its tasks are deleted, listed and brought back as one.
 */

/** For how long a deleted thing can be brought back. */
export const RESTORE_DAYS = 30

/** What an entry can be: every kind of thing, a folder of notes, a web link on a thing, and a team. */
export const DELETED_KINDS = [...OBJECT_TYPES, 'folder', 'resource', 'team'] as const
const deletedKind = z.enum(DELETED_KINDS)
export type DeletedKind = z.infer<typeof deletedKind>

/** The kinds whose delete can be undone: what the question before a delete may promise. */
export const RESTORABLE: readonly DeletedKind[] = [
  'folder',
  'note',
  'project',
  'reading',
  'task',
  'person',
  'organisation',
  'communication',
  'meeting',
  'resource',
  'team',
]

/**
 * What a delete answers with. `undo` is what brings the thing back, for the Undo beside the message
 * and for as long as the list keeps it; null when this delete cannot be undone here.
 */
export const deletedResponse = z.object({
  undo: z.object({ deletionId, until: instant }).nullable(),
})
export type DeletedResponse = z.infer<typeof deletedResponse>

const count = z.number().int().nonnegative()

/** What directly holds a thing: a task its parent or its project, a note its folder or its thing. */
const holder = z.object({ type: deletedKind, id: objectId, title: z.string() })

/**
 * What of a meeting went: a meeting held once, the whole series, or its end, every date from `from`
 * on. After the end went the meeting itself is still there, and may be ended again earlier: each
 * is an entry of its own.
 */
const meetingSpan = z.discriminatedUnion('span', [
  z.object({ span: z.literal('once') }),
  z.object({ span: z.literal('whole') }),
  z.object({ span: z.literal('end'), from: localTime }),
])

const deletion = z.object({
  id: deletionId,
  type: deletedKind,
  /** The thing's own id: its address is the same once it is back. */
  objectId,
  title: z.string(),
  /** What held it when it was deleted, by its name of then; null when nothing did. */
  in: holder.nullable(),
  /** For a meeting only. */
  meeting: meetingSpan.nullable(),
  /** For a message only: how it went, and who was at the other end. */
  message: z
    .object({
      channel: z.enum(CHANNELS),
      direction: z.enum(['sent', 'received']),
      names: z.array(z.string()),
    })
    .nullable(),
  /** For a project only: its square, as it was. */
  square: z.object({ color: z.enum(projectColors), initials: z.string() }).nullable(),
  /** For a team only: its colour, as it was; null for one that was deleted before this was kept. */
  color: z.enum(projectColors).nullable(),
  /** How many tasks went with it: a project's, or those under a task. */
  tasks: count,
  /** For a team only: how many members it had, its owner among them. */
  people: count,
  /** Who deleted it, in a team; null in a private workspace and when the account is gone. */
  by: whoResponse.nullable(),
  deletedAt: instant,
  /** The last moment it can be brought back: the end of the account's day, 30 days on. */
  until: instant,
  /** The account's days from today to the day of `until`: 30 on the first day, 0 on the last. */
  daysLeft: count,
})
export type Deletion = z.infer<typeof deletion>

/** Newest first. */
export const deletionsQuery = z
  .object({
    /** In the name. */
    q: listSearch,
    type: deletedKind.optional(),
    /** Who deleted it. */
    by: userId.optional(),
    ...pageQuery(LIST_PAGE),
  })
  .strict()
export type DeletionsQuery = z.input<typeof deletionsQuery>

export const deletionsResponse = z.object({
  deletions: z.array(deletion),
  ...listTotals,
  /** When the newest of `all` was deleted, whatever is asked; null when there is none. */
  newest: instant.nullable(),
  /** Each kind's own number, the same whatever is asked; a kind with none is left out. */
  kinds: z.array(z.object({ type: deletedKind, count })),
  /** In a team, who deleted them and how many each, the same whatever is asked; by name. */
  people: z.array(whoResponse.extend({ count })),
  page: pageInfo,
})
export type DeletionsResponse = z.infer<typeof deletionsResponse>

export const deletionParams = z.object({ id: deletionId }).strict()

/** Why a thing is not back where it was. */
const NOT_BACK_THERE = [
  /** What held it is gone: `lost` says which kind of thing that was. */
  'gone',
  /** Its parent task repeats, or is as deep as tasks go, and can have no subtasks now. */
  'no_subtasks',
  /** The day, or the meeting's date, that it was the note of has a new note. */
  'new_note',
] as const

/**
 * A thing that is back, as it is now. Bringing back one that is back already answers this too, with
 * nothing missing: that is the state asked for.
 */
export const restoredResponse = z.object({
  type: deletedKind,
  objectId,
  title: z.string(),
  /** What holds it now, by its name of now. */
  in: holder.nullable(),
  /** Whether that is an archived project, or is in one. */
  archived: z.boolean(),
  /** For a meeting only: what of it is back. */
  meeting: meetingSpan.nullable(),
  /** Null when it is back where it was. */
  elsewhere: z
    .object({
      why: z.enum(NOT_BACK_THERE),
      /**
       * With `gone`, the kind of what held it, a message's thread being a `communication`; with
       * `new_note`, `meeting` for the note of a meeting's date and null for a day's.
       */
      lost: deletedKind.nullable(),
    })
    .nullable(),
  /** The name it had, when that is taken now and `title` is another. */
  renamedFrom: z.string().nullable(),
  /** It is back without its repeat, since the next one of its series goes on. */
  repeatsNoMore: z.boolean(),
  /** The series was changed since: its dates are back, and how it repeats stays as it is now. */
  seriesStays: z.boolean(),
  /**
   * For a task only: the name of whose it was, who is not in the team any more, so that it is back
   * without a person.
   */
  personLeft: z.string().nullable(),
  /** Of a folder's notes and folders, how many were moved elsewhere since and stay there. */
  leftElsewhere: count,
  /** Connections to things that are deleted too: each is back when that thing is. */
  missingConnections: count,
})
export type RestoredResponse = z.infer<typeof restoredResponse>

/**
 * Why an entry cannot be brought back, or deleted for ever: the `type` of the refusal, whose
 * `title` is the sentence for the person.
 */
export const DELETION_REFUSALS = {
  /** Its days are over. */
  expired: 'urn:ctws:problem:restore-expired',
  /** It was brought back and deleted again since: another entry has it. */
  deletedAgain: 'urn:ctws:problem:deleted-again',
  /** What it belongs to is deleted too and comes first: a web link's page, an end's series. */
  ownerDeleted: 'urn:ctws:problem:restore-owner-deleted',
  /** What it belongs to is gone for ever. */
  ownerGone: 'urn:ctws:problem:restore-owner-gone',
  /** The end of a series that was changed so that it does not fit. */
  seriesChanged: 'urn:ctws:problem:restore-series-changed',
  /** An older version kept it in a way that can no longer be read. */
  tooOld: 'urn:ctws:problem:restore-too-old',
  /** To be deleted for ever, but it was brought back in the meantime. */
  isBack: 'urn:ctws:problem:already-restored',
  /** To be emptied, but there are more than the person was asked about. */
  moreThanAsked: 'urn:ctws:problem:more-than-asked',
} as const

/**
 * Empties the list as the person was asked about it: `newest` and `all` of one answer of the list.
 * What was deleted later stays; more than `count` of them up to `upTo` is refused.
 */
export const emptyDeletionsQuery = z
  .object({ upTo: instant, count: z.coerce.number().int().nonnegative() })
  .strict()
export const emptiedResponse = z.object({ count })
