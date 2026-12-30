import { z } from 'zod'
import {
  calendarDate,
  documentText,
  instant,
  nameText,
  patchOf,
  titleText,
  viewQuery,
  writtenFrom,
} from './common'
import { meetingId, noteFolderId, noteId, objectId, taskId } from './id'
import { localTime } from './meeting'
import { LIST_PAGE, pageInfo, pageQuery, listSearch, listTotals, monthCounts } from './page'

/**
 * A note: Markdown that stands alone or hangs on another thing. A meeting's notes are
 * notes hung on the meeting; one hung on a single occurrence names it. A note on its own may sit in
 * one folder, and may be pinned; one hung on a thing goes where the thing is.
 */

/** What a note may hang on: a meeting, a project, a person or an organisation. */
export const NOTE_ANCHOR_TYPES = ['meeting', 'project', 'person', 'organisation'] as const

/** What a note hangs on, and which occurrence when the thing is a meeting series. */
const anchor = z
  .object({
    type: z.enum(NOTE_ANCHOR_TYPES),
    id: objectId,
    /** A meeting occurrence's local time, `YYYY-MM-DDTHH:mm`, for a note on one occurrence. */
    occurrenceId: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .nullish(),
  })
  .strict()
  .refine((a) => !a.occurrenceId || a.type === 'meeting', {
    message: 'only a meeting has occurrences',
    path: ['occurrenceId'],
  })
export type NoteAnchor = z.infer<typeof anchor>

export const noteParams = z.object({ id: noteId }).strict()

const noteFields = {
  title: titleText.nullable(),
  body: documentText,
  anchor: anchor.nullable(),
}

export const createNoteBody = z
  .object({
    /**
     * Made in the page as its editor opens: a create sent again with it, its answer lost, writes
     * that note and makes no other.
     */
    id: noteId,
    ...noteFields,
    /** Made in a folder: a note on its own only (409). */
    folderId: noteFolderId.nullable(),
    /** What it sent with no answer, where it did: it may have put any of those there. */
    from: writtenFrom,
  })
  .partial()
  .required({ body: true })
  .strict()
export type CreateNoteBody = z.infer<typeof createNoteBody>

export const updateNoteBody = patchOf({
  ...noteFields,
  /** The folder it sits in; null takes it out. A note hung on a thing has none (409). */
  folderId: noteFolderId.nullable(),
  /** Pinned to the top of the list, a note on its own only (409). */
  pinned: z.boolean(),
  /** With it, only what the body changed is changed: what others wrote since stays. */
  from: writtenFrom,
})
export type UpdateNoteBody = z.infer<typeof updateNoteBody>

export const noteResponse = z.object({
  id: noteId,
  title: z.string().nullable(),
  body: z.string(),
  anchor: z
    .object({
      type: z.enum(NOTE_ANCHOR_TYPES),
      id: objectId,
      occurrenceId: z.string().nullable(),
      /** The thing's name, when it can be seen. */
      title: z.string().nullable(),
    })
    .nullable(),
  /** The folder it sits in, a note on its own only. */
  folderId: noteFolderId.nullable(),
  /** When it was pinned; null when it is not. */
  pinnedAt: instant.nullable(),
  /** Words in the body, for "1,850 words". */
  words: z.number().int().nonnegative(),
  /** The occurrence a meeting note is about, kept after the meeting is gone. */
  heldAt: instant.nullable(),
  /**
   * The day a day's note is about, written at the end of it: one a day, on nothing, in no folder,
   * with no title of its own ("Notes on Wednesday, November 4" is said from the day).
   */
  day: calendarDate.nullable(),
  createdAt: instant,
  updatedAt: instant,
})
export type NoteResponse = z.infer<typeof noteResponse>

/** Every note, newest first; or those hung on one thing (`anchor=<type>:<id>`). */
export const noteListQuery = z
  .object({
    anchor: z
      .string()
      .regex(/^[a-z]+:[0-9a-fA-F-]{36}$/, 'expected <type>:<id>')
      .optional(),
    /** In the title or the text, or in the name a day’s or a meeting’s note goes by. */
    q: listSearch,
    /** A folder's notes, those of the folders in it too. */
    folderId: noteFolderId.optional(),
    pinned: z.literal('true').optional(),
    /** Only the notes on another thing. */
    onThing: z.literal('true').optional(),
    /** `edited` (the default) is the latest first; `title` is A to Z, a first line where no title. */
    sort: z.enum(['edited', 'title']).optional(),
    ...pageQuery(LIST_PAGE),
  })
  .strict()
export type NoteListQuery = z.input<typeof noteListQuery>

const count = z.number().int().nonnegative()

export const notesResponse = z.object({
  notes: z.array(noteResponse),
  ...listTotals,
  /** Each filter's own number, the same whatever is asked. */
  counts: z.object({
    pinned: count,
    onThing: count,
    folders: z.array(z.object({ id: noteFolderId, count })),
  }),
  months: monthCounts,
  page: pageInfo,
})

/**
 * A folder of notes: up to three deep, its name its own among the folders beside
 * it, open or closed in the sidebar as it was left.
 */
export const noteFolderParams = z.object({ id: noteFolderId }).strict()

/** A new folder: its name, and the folder it goes in; none puts it at the top. */
export const noteFolderBody = z
  .object({ name: nameText, parentId: noteFolderId.nullable().optional() })
  .strict()
export type NoteFolderBody = z.infer<typeof noteFolderBody>

/** A folder renamed, moved (null: to the top), or opened or closed in the sidebar. */
export const noteFolderPatch = z
  .object({ name: nameText, parentId: noteFolderId.nullable(), open: z.boolean() })
  .partial()
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'nothing to change' })
export type NoteFolderPatch = z.infer<typeof noteFolderPatch>

export const noteFolderResponse = z.object({
  id: noteFolderId,
  parentId: noteFolderId.nullable(),
  name: z.string(),
  open: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
})
export type NoteFolderResponse = z.infer<typeof noteFolderResponse>

/** Every folder, by name. */
export const noteFoldersResponse = z.object({ folders: z.array(noteFolderResponse) })

export const dayNoteParams = z.object({ day: calendarDate }).strict()

/**
 * A day's note as written; an empty body takes the note away, so leaving one blank keeps none. A
 * page that knows of no note for the day names the one its words are to make.
 */
export const putDayNoteBody = z
  .object({ body: documentText, id: noteId.optional(), from: writtenFrom.optional() })
  .strict()

export type PutDayNoteBody = z.infer<typeof putDayNoteBody>

export const dayNoteResponse = z.object({ note: noteResponse.nullable() })

/** A meeting's earlier occurrences, for what their notes left unticked: "From earlier". */
export const earlierQuery = viewQuery('earlier', { meetingId, recurrenceId: localTime })

/** How far back "From earlier" looks; what is older has had its chance. */
export const EARLIER_DAYS = 90

const openItem = z.object({
  /** Its line in the note, from 0. */
  line: z.number().int().nonnegative(),
  /** Its words, after the box. */
  text: z.string(),
})

/** By the occurrence whose notes they are in, the latest first. */
export const earlierResponse = z.object({
  groups: z.array(
    z.object({
      noteId,
      /** The part of a changed series the occurrence is in. */
      meetingId,
      recurrenceId: z.string(),
      heldAt: instant.nullable(),
      items: z.array(openItem),
    }),
  ),
})

export type EarlierResponse = z.infer<typeof earlierResponse>

/**
 * Tick one item of a note's checklist, as it was read: its line, and its words to be sure. `done:
 * false` takes the tick away.
 */
export const tickItemBody = openItem.extend({ done: z.boolean().optional() }).strict()

/** An open item, as it was read, and the task that was made of it. */
export const itemTaskBody = openItem.extend({ taskId, title: titleText }).strict()
