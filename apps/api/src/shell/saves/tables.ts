import type { WorkspaceId } from '@ctws/contracts'
import { bigint, boolean, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { workspaces } from '../auth/tables'

/**
 * The last save written of each editor of a note or a task, so that the server knows which of the
 * texts its page sent is stored. An editor is a page's one draft, so it has one row, which stays as
 * long as what it wrote: gone, "none landed" and "forgotten" would be the same.
 */
export const saveMarks = pgTable(
  'save_marks',
  {
    workspaceId: uuid('workspace_id')
      .$type<WorkspaceId>()
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    editor: text('editor').notNull(),
    save: bigint('save', { mode: 'number' }).notNull(),
    /** The note or the task that save wrote. */
    wrote: uuid('wrote'),
    /** Whether a first write put the editor's words in the note: they are then its own part. */
    placed: boolean('placed').notNull().default(false),
    /** The name the page's last first write gave a note, where it gave one. */
    title: text('title'),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.editor] })],
)
