import {
  NOTE_ANCHOR_TYPES,
  type NoteFolderId,
  type NoteId,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { inList } from '../../platform/db/sql'
import { userKeys, workspaceKeys } from '../../shell/auth'

/**
 * A folder of notes: up to three deep, its name its own among the folders
 * beside it, open or closed in the sidebar as it was left. Deleting one moves what is in it up a
 * level first (`deleteFolder`); the parent's own `on delete set null` is only a backstop.
 */
export const noteFolders = pgTable(
  'note_folders',
  {
    id: uuid('id').$type<NoteFolderId>().primaryKey(),
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaceKeys.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id')
      .$type<NoteFolderId>()
      .references((): AnyPgColumn => noteFolders.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    open: boolean('open').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // At the top, where there is no parent, the names are each other's too: nulls not distinct.
  (t) => [
    unique('note_folders_parent_name_key').on(t.workspaceId, t.parentId, t.name).nullsNotDistinct(),
  ],
)

export type NoteFolder = typeof noteFolders.$inferSelect

/**
 * A note: Markdown on its own or hung on another thing, named by type and id with no
 * foreign key. A note on one occurrence of a meeting names the occurrence's local time.
 */
export const notes = pgTable(
  'notes',
  {
    id: uuid('id').$type<NoteId>().primaryKey(),
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaceKeys.id, { onDelete: 'cascade' }),
    title: text('title'),
    body: text('body').notNull(),
    anchorType: text('anchor_type').$type<(typeof NOTE_ANCHOR_TYPES)[number]>(),
    anchorId: uuid('anchor_id'),
    occurrenceId: text('occurrence_id'),
    /**
     * The instant of the occurrence a note was hung on: a meeting note is about that day,
     * whenever it was written, and keeps the day after the meeting is gone.
     */
    heldAt: timestamp('held_at', { withTimezone: true }),
    /** Its folder, a note on its own only; a folder deleted leaves its notes in none. */
    folderId: uuid('folder_id')
      .$type<NoteFolderId>()
      .references(() => noteFolders.id, { onDelete: 'set null' }),
    /** A day's note: the day it is about, written when the day was wrapped up. */
    day: date('day'),
    /** When it was pinned to the top of the list, a note on its own only. */
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
    /** Who made it and who last changed it; empty from before teams, or when the account is gone. */
    madeById: uuid('made_by_id')
      .$type<UserId>()
      .references(() => userKeys.id, { onDelete: 'set null' }),
    changedById: uuid('changed_by_id')
      .$type<UserId>()
      .references(() => userKeys.id, { onDelete: 'set null' }),
    /**
     * The `updated_at` that `changed_by_id` goes with. Another one there: the row was changed since
     * by what does not say who, a version before this or the server itself.
     */
    changedByAt: timestamp('changed_by_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notes_workspace_updated_idx').on(t.workspaceId, t.updatedAt.desc()),
    index('notes_anchor_idx').on(t.workspaceId, t.anchorType, t.anchorId),
    index('notes_folder_idx').on(t.folderId),
    check('notes_anchor_type_check', inList(t.anchorType, NOTE_ANCHOR_TYPES)),
    // One a day, and a day's note is that and nothing else: on nothing, in no folder, untitled.
    uniqueIndex('notes_workspace_day_key')
      .on(t.workspaceId, t.day)
      .where(sql`${t.day} is not null`),
    check(
      'notes_day_on_its_own',
      sql`${t.day} is null or (${t.anchorType} is null and ${t.folderId} is null and ${t.title} is null)`,
    ),
    check(
      'notes_shelved_on_its_own',
      sql`${t.anchorType} is null or (${t.folderId} is null and ${t.pinnedAt} is null)`,
    ),
    check(
      'notes_anchor_shape',
      sql`(${t.anchorType} is null and ${t.anchorId} is null and ${t.occurrenceId} is null)
          or (${t.anchorType} is not null and ${t.anchorId} is not null
              and (${t.occurrenceId} is null or ${t.anchorType} = 'meeting'))`,
    ),
  ],
)

export type Note = typeof notes.$inferSelect
