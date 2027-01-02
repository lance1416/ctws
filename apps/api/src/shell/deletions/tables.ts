import {
  DELETED_KINDS,
  type DeletedKind,
  type Deletion,
  type DeletionId,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { index, check, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { inList } from '../../platform/db/sql'
import { users, workspaces } from '../auth/tables'
import type { Kept } from './kept'

/** What the list says of an entry beside its name and its days. */
export type Facts = Pick<
  Deletion,
  'in' | 'meeting' | 'message' | 'square' | 'color' | 'tasks' | 'people'
>

/** An entry with nothing to say; one of an older version may lack a fact that came later. */
export const NO_FACTS: Facts = {
  in: null,
  meeting: null,
  message: null,
  square: null,
  color: null,
  tasks: 0,
  people: 0,
}

/**
 * One delete a person made, with a copy of all it took, from which it is brought back until
 * `until`. After that the copy and the names go; the bare row stays as long again, so that a page
 * left open is told that the days are over. Nothing that lists entries reads `kept`: a project's
 * can be megabytes.
 */
export const deletions = pgTable(
  'deletions',
  {
    id: uuid('id').$type<DeletionId>().primaryKey(),
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    objectType: text('object_type').$type<DeletedKind>().notNull(),
    objectId: uuid('object_id').notNull(),
    title: text('title').notNull(),
    /** When the thing was deleted. Not `deletedAt`, by which `scoped` knows a row that is gone. */
    wentAt: timestamp('deleted_at', { withTimezone: true }).notNull(),
    /**
     * Who did it. Empty from before teams, from the version before this one, for what the server did
     * by itself, and when the account is gone. Whoever it was, anyone in the workspace may
     * bring the thing back.
     */
    byId: uuid('by_id')
      .$type<UserId>()
      .references(() => users.id, { onDelete: 'set null' }),
    until: timestamp('until', { withTimezone: true }).notNull(),
    facts: jsonb('facts').$type<Facts>(),
    kept: jsonb('kept').$type<Kept>(),
    /** When it was brought back: a second restore is then answered as the first was. */
    restoredAt: timestamp('restored_at', { withTimezone: true }),
  },
  (t) => [
    index('deletions_workspace_idx').on(t.workspaceId, t.wentAt.desc()),
    check('deletions_type_check', inList(t.objectType, DELETED_KINDS)),
  ],
)

export type DeletionRow = typeof deletions.$inferSelect
/** An entry without its copy. */
export type EntryRow = Omit<DeletionRow, 'kept'>
