import type { WorkspaceId } from '@ctws/contracts'
import { bigint, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { workspaces } from '../auth/tables'

/**
 * The last save written of each editor that has written a note or a task, so that the server knows
 * which of the texts a page sent is stored. A row is as long as what it is of: gone, "none landed"
 * and "forgotten" would be the same.
 */
export const saveMarks = pgTable(
  'save_marks',
  {
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** A note's or a task's id, or the day or occurrence a note is written by. */
    place: text('place').notNull(),
    editor: text('editor').notNull(),
    save: bigint('save', { mode: 'number' }).notNull(),
    /** The name the page's last first write gave a note, where it gave one. */
    title: text('title'),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.place, t.editor] })],
)
